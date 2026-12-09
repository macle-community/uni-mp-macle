/**
 * Toolkit archive download: streaming HTTP(S) fetch with redirects, progress reporting and
 * cancellation. Used by toolkit/install.ts (prepareToolkit) and simulator/resolve.ts.
 */

import * as vscode from 'vscode';
import { loadToolkitConfig } from '../compiler-cli';
import fs from 'node:fs';
import { state as extState } from '../state';
import https from 'node:https';

export class DownloadInterruptedError extends Error {}

export function downloadToolkitAttempt(
  url: URL,
  destination: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
  state: { received: number; reportedPercent: number },
  redirects: number,
  token?: vscode.CancellationToken,
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const config = loadToolkitConfig();
    if (!config) {
      reject(new Error('The toolkit configuration was not loaded.'));
      return;
    }
    if (redirects > config.download.redirectLimit) {
      reject(new Error('The toolkit download exceeded the redirect limit.'));
      return;
    }
    if (token?.isCancellationRequested) {
      reject(new Error('Download cancelled by user.'));
      return;
    }

    // Resume support: pick up where a previous attempt left off.
    let resumeFrom = 0;
    try {
      resumeFrom = fs.statSync(destination).size;
    } catch {
      resumeFrom = 0;
    }
    if (resumeFrom > 0) {
      extState.outputChannel.appendLine(`Resuming download from byte ${resumeFrom}...`);
    }

    const headers: Record<string, string> = {};
    if (resumeFrom > 0) headers['Range'] = `bytes=${resumeFrom}-`;

    const request = https.get(url, { headers }, (response) => {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        response.resume();
        const location = response.headers.location;
        if (!location) {
          reject(new Error(`The toolkit server returned HTTP ${status} without a redirect URL.`));
          return;
        }
        const redirectUrl = new URL(location, url);
        if (redirectUrl.protocol !== 'https:') {
          reject(new Error('The toolkit server redirected to a non-HTTPS URL.'));
          return;
        }
        void downloadToolkitAttempt(
          redirectUrl,
          destination,
          progress,
          state,
          redirects + 1,
          token,
        ).then(resolve, reject);
        return;
      }

      // Server ignored the Range header and is restarting from scratch.
      if (status === 200 && resumeFrom > 0) {
        response.destroy();
        extState.outputChannel.appendLine(
          'Server does not support resume (HTTP 200 for range request); restarting download.',
        );
        fs.promises
          .rm(destination, { force: true })
          .then(() =>
            downloadToolkitAttempt(
              url,
              destination,
              progress,
              { received: 0, reportedPercent: 0 },
              redirects,
              token,
            ),
          )
          .then(resolve, reject);
        return;
      }

      // Range beyond file size — the partial file is already complete.
      if (status === 416) {
        response.resume();
        fs.promises.stat(destination).then(
          (stat) => resolve(stat.size),
          () => reject(new Error('The toolkit server returned HTTP 416 for the resume request.')),
        );
        return;
      }

      if (status !== 200 && status !== 206) {
        response.resume();
        reject(new Error(`The toolkit server returned HTTP ${status}.`));
        return;
      }

      const resuming = status === 206;
      const rangeTotal = Number(response.headers['content-length']);
      const total =
        Number.isFinite(rangeTotal) && rangeTotal > 0
          ? resuming
            ? resumeFrom + rangeTotal
            : rangeTotal
          : undefined;

      state.received = resuming ? resumeFrom : 0;
      state.reportedPercent = 0;

      const output = fs.createWriteStream(destination, { flags: resuming ? 'a' : 'w' });
      response.on('data', (chunk: Buffer) => {
        if (token?.isCancellationRequested) {
          response.destroy();
          output.destroy();
          reject(new Error('Download cancelled by user.'));
          return;
        }
        state.received += chunk.length;
        const receivedMb = (state.received / (1024 * 1024)).toFixed(1);
        if (total && total > 0) {
          const percent = Math.floor((state.received / total) * 100);
          progress.report({
            message: `${percent}% (${receivedMb} MB)`,
            increment: Math.max(0, percent - state.reportedPercent),
          });
          state.reportedPercent = Math.max(state.reportedPercent, percent);
        } else {
          progress.report({ message: `${receivedMb} MB` });
        }
      });
      response.on('error', reject);
      response.on('aborted', () => {
        output.destroy();
        reject(new DownloadInterruptedError('The toolkit download was interrupted.'));
      });
      output.on('error', reject);
      output.on('finish', () => {
        output.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          if (total && state.received < total) {
            reject(
              new DownloadInterruptedError(
                `The toolkit download ended early (${state.received} of ${total} bytes).`,
              ),
            );
            return;
          }
          resolve(total);
        });
      });
      response.pipe(output);
    });
    request.setTimeout(config.download.timeoutMs, () =>
      request.destroy(new DownloadInterruptedError('The toolkit download timed out.')),
    );
    request.on('error', reject);

    token?.onCancellationRequested(() => {
      request.destroy(new Error('Download cancelled by user.'));
    });
  });
}

export async function downloadToolkitFile(
  url: URL,
  destination: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>,
  state: { received: number; reportedPercent: number },
  redirects = 0,
  token?: vscode.CancellationToken,
): Promise<void> {
  const maxAttempts = 10;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await downloadToolkitAttempt(url, destination, progress, state, redirects, token);
      return;
    } catch (error) {
      if (token?.isCancellationRequested) throw error;
      const message = String(error);
      const recoverable =
        error instanceof DownloadInterruptedError ||
        message.includes('interrupted') ||
        message.includes('timed out') ||
        message.includes('ECONNRESET') ||
        message.includes('EPIPE') ||
        message.includes('ETIMEDOUT') ||
        message.includes('socket hang up');
      if (!recoverable || attempt === maxAttempts) throw error;
      const delayMs = Math.min(2000 * attempt, 10000);
      extState.outputChannel.appendLine(
        `Download attempt ${attempt}/${maxAttempts} failed (${message}). Retrying in ${Math.round(delayMs / 1000)}s...`,
      );
      void vscode.window.showInformationMessage(
        `Toolkit download interrupted — resuming automatically (attempt ${attempt + 1} of ${maxAttempts})...`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

<template>
  <view class="ms-webview-wrap">
    <web-view :src="src" @message="onMessage" />
  </view>
</template>

<script setup lang="ts">
/**
 * Tier 4 escape hatch for true WebGL / Three.js / Babylon.js 3D games.
 * Requires an allowlisted HTTPS domain in Macle / WeChat mini-program settings.
 */
defineProps<{ src: string }>()
const emit = defineEmits<{ (e: 'message', payload: unknown): void }>()

function onMessage(event: { detail?: { data?: unknown } }): void {
  emit('message', event?.detail?.data)
}
</script>

<style scoped lang="scss">
.ms-webview-wrap {
  position: relative;
  width: 100%;
  height: 100%;
}
</style>

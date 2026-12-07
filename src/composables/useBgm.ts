import { onBeforeUnmount, onMounted, ref } from 'vue'
import { isBgmMuted, setBgmMuted, startBgm, stopBgm, type BgmTrack } from '../lib/bgm'

/** 主持畫面：進頁面就播背景音樂（要等第一次點擊才會出聲），離開就停；回傳開關 */
export function useBgm(track: BgmTrack) {
  const on = ref(!isBgmMuted())
  onMounted(() => startBgm(track))
  onBeforeUnmount(stopBgm)
  const toggle = () => {
    on.value = !on.value
    setBgmMuted(!on.value)
  }
  return { on, toggle }
}

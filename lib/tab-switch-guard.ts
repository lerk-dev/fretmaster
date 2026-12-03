/**
 * 「练习中切换页面要不要先确认」的判据（纯函数，便于穷举测试）。
 *
 * 为什么需要它：练习进行中切 tab 会调用 `resetPractice()` —— 分数与当前题目一起清零。
 * 在移动端底部导航（拇指容易误触）与桌面侧栏都会发生。Solo 3.0 的做法是先确认。
 *
 * 判据只有三条，缺一条都会出现「该问的不问」或「不该问的每次都问」：
 *   ① 正在练习（`isPlaying`）；
 *   ② 用户没有关掉这个确认（默认开）；
 *   ③ 确实换了页面 —— 点当前 tab 只是重复点击（如「课程」二次点击回到总览），不是切换。
 */
export function shouldConfirmTabSwitch(input: {
  isPlaying: boolean
  confirmEnabled: boolean
  fromTab: string
  toTab: string
}): boolean {
  const { isPlaying, confirmEnabled, fromTab, toTab } = input
  if (!isPlaying || !confirmEnabled) return false
  return fromTab !== toTab
}

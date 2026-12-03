/**
 * Jam 混音的「这一拍某个声部该不该出声」判据。
 *
 * 存在意义：混音条上有两组互斥语义 ——
 *   · 静音（mute）：每个声部一个开关，关掉就不出声；
 *   · 单独试听（solo）：临时只留一个声部，用来听清自己正在练的那条线。
 * 两者组合后「到底出不出声」不是简单的 `parts[part]`，一旦在排程里各写一份
 * （鼓一处、贝斯一处、click 一处），改语义必然只改到一半 ——
 * 所以判定收在这里，`hooks/use-jam-player.ts` 的 scheduleBeat 四个分支共用。
 */
export type JamMixPart = 'drums' | 'bass' | 'comp' | 'click'

/**
 * @param parts    各声部开关（true = 用户没静音）
 * @param soloPart 正在单独试听的声部；null = 没有 solo
 * @param part     当前要判定的声部
 *
 * 规则：
 *  1. solo 生效时**只有**该声部出声（连节拍器 click 也让位，否则试听时全是咔哒声）；
 *  2. 没有 solo 时退回用户自己的开关状态。
 */
export function isJamPartAudible(
  parts: Record<JamMixPart, boolean>,
  soloPart: JamMixPart | null,
  part: JamMixPart
): boolean {
  if (soloPart) return soloPart === part
  return Boolean(parts[part])
}

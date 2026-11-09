/** Whether a bot's replies are read aloud: its own choice when it has one, else the Preferences setting. Pure. */
export function effectiveReadAloud(bot: { voice: { readAloud?: boolean } }, settings: { readAloud: boolean }): boolean {
  return bot.voice.readAloud ?? settings.readAloud
}

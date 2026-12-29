export const rendererFiles = {
  meetingRecorder: ".webpack/renderer/meeting_recorder/index.js",
  hub: ".webpack/renderer/hub/index.js",
} as const;

const finishedOnlyExtensionTab = /([\w$]+)=\(0,[\w.$]+\)\(([\w$]+)=>\2\.extensionNotepadTab\?\?null\),([\w$]+)=([\w$]+)&&([\w$]+)\?\1:null/g;

export function showExtensionTabWhileRecording(source: string): string | null {
  const matches = [...source.matchAll(finishedOnlyExtensionTab)];
  const [match] = matches;
  if (matches.length !== 1 || match === undefined) return null;
  const [whole, tab, , visible, , allowed] = match;
  if (tab === undefined || visible === undefined || allowed === undefined) return null;
  const rewritten = whole.replace(/,[\w$]+=[\w$]+&&([\w$]+)\?([\w$]+):null$/, `,${visible}=${allowed}?${tab}:null`);
  return source.slice(0, match.index) + rewritten + source.slice(match.index + whole.length);
}

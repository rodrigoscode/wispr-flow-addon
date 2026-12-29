export interface NotepadTabOptions {
  readonly title: string;
  readonly renderFileName: string;
}

export interface HubPageOptions {
  readonly id: string;
  readonly title: string;
  readonly renderFileName: string;
}

export interface WisprHub {
  readonly registerPage?: (options: HubPageOptions) => void;
  readonly openPage?: (id?: string) => void;
}

export interface WisprStore {
  readonly registerValue?: (name: string, getter: () => unknown) => void;
  readonly registerQuery?: (name: string, handler: (args: unknown) => Promise<unknown>) => void;
  readonly invalidateValue?: (...names: string[]) => void;
}

export interface WisprExtensionHost {
  readonly store?: WisprStore;
  readonly hub?: WisprHub;
  readonly registerNotepadTab?: (options: NotepadTabOptions) => void;
  readonly onNotetakerStateChange?: (callback: (event: unknown) => void) => void;
  readonly onNotetakerTranscriptChunk?: (callback: (event: unknown) => void) => void;
}

export interface WisprExtension {
  main(host: WisprExtensionHost): Promise<void>;
  dispose(): void;
}

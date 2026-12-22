// Stands in for Obsidian, which only exists inside the app
export class TFile {
  basename: string;
  constructor(public path: string) {
    this.basename = path.split("/").pop()!.replace(/\.md$/, "");
  }
}

/** A vault holding these notes: path → properties. */
export function fakeApp(notes: Record<string, Record<string, unknown>>): any {
  const files = Object.keys(notes).map((path) => new TFile(path));
  const find = (path: string) => files.find((file) => file.path === path) ?? null;
  return {
    vault: { getMarkdownFiles: () => files, getAbstractFileByPath: find },
    metadataCache: { getFileCache: (file: TFile) => ({ frontmatter: notes[file.path] }) },
    fileManager: {
      processFrontMatter: async (file: TFile, edit: (fm: object) => void) =>
        edit(notes[file.path]),
    },
  };
}

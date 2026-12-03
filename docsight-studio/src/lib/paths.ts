/** The last segment of a path: what a person calls the file. */
export const baseName = (path: string) => path.split('/').pop() ?? path

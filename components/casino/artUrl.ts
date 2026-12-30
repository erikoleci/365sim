// Pictures keep their file name when they are redrawn, and browsers keep them for a day. The mark of the build is added to the
// address, so after every new version of the site everybody sees the new pictures at once.
declare const __ART_V__: string | undefined;
const V = typeof __ART_V__ === 'string' ? __ART_V__ : '0';
export const artUrl = (path: string) => `${path}?v=${V}`;

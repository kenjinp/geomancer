// The headless esbuild bundle loads these grids with its binary loader.
declare module "*.i16" {
  const bytes: Uint8Array;
  export default bytes;
}

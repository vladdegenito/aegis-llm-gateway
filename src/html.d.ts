// esbuild bundles *.html as a text string (loader configured in scripts/build.ts),
// so the dashboard ships inside the Worker with no runtime asset fetch.
declare module "*.html" {
  const content: string;
  export default content;
}

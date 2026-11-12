// Node can't load Deno's "npm:" imports; tests only need pure functions, so
// those packages are replaced with empty stand-ins.
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('npm:') || specifier.startsWith('jsr:') || specifier.startsWith('https://')) {
    return { url: 'data:text/javascript,export class XMLParser{parse(){return {}}};export const createClient=()=>({});export default {};', shortCircuit: true };
  }
  return next(specifier, context);
}

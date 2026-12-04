import {createServer} from 'vite';

export const ignoreFixtureOutput = ['**/.studio/**','**/validation/**','**/release/**'];

export async function startFixtureServer({server: options, ...config}) {
 const server = await createServer({
  ...config,
  server: {...options, host:'127.0.0.1', port:0, strictPort:false},
 });
 await server.listen();
 return {server, base:`http://127.0.0.1:${server.httpServer.address().port}`};
}

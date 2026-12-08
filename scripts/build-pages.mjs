import { build } from 'esbuild'
import { mkdir, readdir, readFile, writeFile, cp } from 'node:fs/promises'
import { join } from 'node:path'

const output = process.argv[2] || 'pages-dist'
const base = process.env.RELAY_PAGES_BASE || ''
if (base && !/^\/[a-zA-Z0-9_-]+$/.test(base)) throw Error('Use a Pages base path like /relay-aevum.')
await mkdir(output, { recursive: true })
for (const file of await readdir('public')) {
  const target = join(output, file)
  if (!/\.(css|js|html)$/.test(file)) {
    await cp(join('public', file), target)
    continue
  }
  let source = await readFile(join('public', file), 'utf8')
  if (file === 'entry.js') {
    source = "import { sitePath } from './pages-runtime.js'\n" + source.replace('location.pathname', 'sitePath(location.pathname)')
  } else if (file === 'app.js') {
    source = "import { sitePath, siteURL } from './pages-runtime.js'\n" + source
    source = source.replaceAll('location.pathname', 'sitePath(location.pathname)')
      .replaceAll('current.pathname', 'sitePath(current.pathname)').replaceAll('dest.pathname', 'sitePath(dest.pathname)')
      .replace("history.pushState(null, '', href)", "history.pushState(null, '', siteURL(href))")
  }
  source = source.replace(/(\b(?:href|src)="|url\(['"]?)(\/(?!\/)[^"'()\s]*)/g, (_, attr, path) => attr + base + path)
  await writeFile(target, source)
}
await cp('openapi.yaml', join(output, 'openapi.yaml'))
await cp('node_modules/lucide-static/icons', join(output, 'icon'), { recursive: true })
await build({
  entryPoints: ['scripts/pages-runtime.mjs'], outfile: join(output, 'pages-runtime.js'), bundle: true,
  minify: true, format: 'esm', platform: 'browser', target: 'es2022',
  define: { __RELAY_PAGES_BASE__: JSON.stringify(base), __RELAY_WALLET_PROXY__: JSON.stringify(process.env.RELAY_WALLET_PROXY === '1') },
  plugins: [{
    name: 'browser-storage',
    setup(builder) {
      builder.onResolve({ filter: /^node:(crypto|path|fs\/promises)$/ }, ({ path }) => ({ path, namespace: 'relay-browser' }))
      builder.onLoad({ filter: /.*/, namespace: 'relay-browser' }, ({ path }) => ({
        resolveDir: process.cwd(),
        contents: {
          'node:crypto': "import {sha256,stringToHex} from 'viem'; export const randomUUID=()=>crypto.randomUUID(); export const randomBytes=(length)=>({toString:()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(length)))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')}); export const createHash=()=>({update:(value)=>({digest:()=>sha256(stringToHex(value)).slice(2)})});",
          'node:path': "export const dirname=()=>'.';",
          'node:fs/promises': "const key=(file)=>'relay-pages-v1:'+file; export const mkdir=async()=>{}; export async function readFile(file){const value=sessionStorage.getItem(key(file)); if(value===null) throw Object.assign(Error('No workspace'),{code:'ENOENT'}); return value}; export async function writeFile(file,value){sessionStorage.setItem(key(file),value)}; export async function rename(from,to){sessionStorage.setItem(key(to),sessionStorage.getItem(key(from)));sessionStorage.removeItem(key(from))};"
        }[path]
      }))
    }
  }]
})
const home = await readFile(join(output, 'index.html'), 'utf8')
await writeFile(join(output, '404.html'), home)
for (const path of ['app','wallet','demo','docs','onboarding','status','login',
  ...['agents','infrastructure','resources','procurement','incidents','treasury','budgets','payments','workflows',
    'chaos','policies','sessions','approvals','audit','analytics','reports','developers','developers/keys',
    'notifications','settings'].map((section) => 'app/' + section)]) {
  await mkdir(join(output, path), { recursive: true })
  await writeFile(join(output, path, 'index.html'), home)
}
await writeFile(join(output, '.nojekyll'), '')
console.log('Built browser sandbox at ' + output + ' for ' + (base || '/'))

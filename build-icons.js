import fs from 'node:fs'
const files = ['index.html', 'src/app.js', 'src/ui.js', 'src/timeline.js']
const strings = files.map((f) => fs.readFileSync(f, 'utf8')).join('')
const icons = new Set([...strings.matchAll(/(?:data-i="|data-icon="|')([a-z][\w-]*)['"]/g)].map((m) => m[1]))
let svg = '<svg xmlns="http://www.w3.org/2000/svg">'
for (const n of icons) {
  const file = 'node_modules/lucide-static/icons/' + n + '.svg'
  if (!fs.existsSync(file)) continue
  const data = fs.readFileSync(file, 'utf8').split('>\n').slice(2).join('>\n').split('</svg>')[0]
  svg += '<symbol id="' + n + '" viewBox="0 0 24 24">' + data + '</symbol>\n'
}
fs.writeFileSync('src/icons.svg', svg + '</svg>')
fs.copyFileSync('node_modules/lucide-static/LICENSE', 'src/LUCIDE-LICENSE')

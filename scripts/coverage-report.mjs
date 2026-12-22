import { readFile, writeFile } from 'node:fs/promises'
import { coverageMarkdown, coverageReport } from './catalog/coverage-report.mjs'

const args = process.argv.slice(2)
const markdown = args.includes('--markdown')
const outIndex = args.indexOf('--out')
const out = outIndex >= 0 ? args[outIndex + 1] : null
const path = args.find((arg, i) => !arg.startsWith('--') && i !== outIndex + 1) ??
  process.env.CATALOG_PATH ?? '.season-catalog/catalog.json'
const report = coverageReport(JSON.parse(await readFile(path, 'utf8')))
const text = markdown ? coverageMarkdown(report) : JSON.stringify(report, null, 2) + '\n'
if (out) await writeFile(out, text)
else process.stdout.write(text)

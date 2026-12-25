// Templates are read-only. The only writer for learned layouts lives in
// accountant-template/output.ts and requires a separately verified company file.
export { readSheet, readUpload, learn } from './accountant-template/source';
export { compile, render } from './accountant-template/skill';

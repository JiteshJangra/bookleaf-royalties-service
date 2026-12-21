import {execFileSync} from 'node:child_process';
import {readFileSync,unlinkSync,existsSync} from 'node:fs';
import {join} from 'node:path';
const cli=process.argv[2]||'/usr/local/lib/node_modules/n8n/bin/n8n';
const {id}=JSON.parse(readFileSync('workflow.json','utf8'));
for (const args of [['import:workflow','--input=workflow.json'],['publish:workflow','--id='+id]]) {
  execFileSync(process.execPath,[cli,...args],{stdio:'inherit'});
}
// The image contains a workflow only. Let each instance create its own settings key.
const f=join(process.env.N8N_USER_FOLDER,'.n8n','config');
if (existsSync(f)) unlinkSync(f);

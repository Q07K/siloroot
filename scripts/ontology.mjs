#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {projectAt} from '../lib/workspace-policy.mjs';
import {migrateOntology} from '../lib/ontology.mjs';

const usage='node scripts/ontology.mjs <project> plan|apply|status|rollback [--scope shared|private] [--revision <plan revision>]';
try {
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    scope:{type:'string'},revision:{type:'string'},help:{type:'boolean'}
  }});
  if(values.help)console.log(usage);
  else {
    if(positionals.length!==2||values.revision!==undefined &&
       (positionals[1]!=='apply'||!/^[a-f0-9]{64}$/.test(values.revision)))throw Error('arguments');
    const cfg=projectAt(positionals[0]);
    console.log(JSON.stringify(await migrateOntology(cfg,positionals[1],values.scope,values.revision)));
  }
} catch (e) {
  const error=/^[a-z-]+$/.test(e.message)?e.message:'migration-unavailable';
  console.error(JSON.stringify({error,usage}));
  process.exitCode=2;
}

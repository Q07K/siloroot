#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {projectAt} from '../lib/workspace-policy.mjs';
import {migrateOntology,ontologyFor} from '../lib/ontology.mjs';

const usage='node scripts/ontology.mjs <project> plan|apply|status|rollback|lookup [--scope shared|private] [--revision <plan revision>] [--query <text>]';
try {
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    scope:{type:'string'},revision:{type:'string'},query:{type:'string'},help:{type:'boolean'}
  }});
  if(values.help)console.log(usage);
  else {
    if(positionals.length!==2||values.revision!==undefined &&
       (positionals[1]!=='apply'||!/^[a-f0-9]{64}$/.test(values.revision)))throw Error('arguments');
    const cfg=projectAt(positionals[0]);
    if(positionals[1]==='lookup'){
      if(!values.query?.trim() || values.query.length>512)throw Error('query-required');
      const graph=await ontologyFor(cfg,values);
      if(!graph)throw Error('no-migration');
      console.log(JSON.stringify(graph));
    } else {
      if(values.query!==undefined)throw Error('arguments');
      console.log(JSON.stringify(await migrateOntology(cfg,positionals[1],values.scope,values.revision)));
    }
  }
} catch (e) {
  const error=/^[a-z-]+$/.test(e.message)?e.message:'migration-unavailable';
  console.error(JSON.stringify({error,usage}));
  process.exitCode=2;
}

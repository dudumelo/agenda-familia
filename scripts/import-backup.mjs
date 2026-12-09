import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {validate} from '../dist/server/index.js';
if(!process.argv[2]||!process.env.DATABASE_URL)throw Error('Use npm run db:import -- /caminho/backup.json após configurar .env.local.');
const raw=JSON.parse(await readFile(process.argv[2],'utf8')),state=validate(raw.state??raw);
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
try{await client.connect();const result=await client.query('INSERT INTO agenda.family_agenda (id,revision,data) VALUES (1,1,$1) ON CONFLICT(id) DO NOTHING',[JSON.stringify({state,operations:[]})]);if(!result.rowCount)throw Error('Destino já contém dados. Use Importar backup na interface para revisar e juntar.');console.log('Backup importado. Transfira anexos separadamente.');}finally{await client.end();}

import pg from 'pg';
import {readFile} from 'node:fs/promises';
if(!process.env.DATABASE_URL)throw Error('Configure DATABASE_URL em .env.local.');
const client=new pg.Client({connectionString:process.env.DATABASE_URL});
try{await client.connect();await client.query('BEGIN');await client.query(await readFile(new URL('../database/schema.sql',import.meta.url),'utf8'));await client.query('COMMIT');console.log('Tabelas criadas. Dados existentes preservados.');}finally{await client.end();}

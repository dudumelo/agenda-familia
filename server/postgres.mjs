// Preserve the existing application's D1 contract, including atomic batches.
export function compile(query, values = []) {
  let index = 0;
  const text = query.replace(/DO UPDATE SET([\s\S]*?)(RETURNING|$)/, (_, assignments, end) =>
    'DO UPDATE SET' + assignments.replace(/(?<![.\w])\b(count|until)\b(?!\s*=)/g, 'pin_attempts.$1') + end
  ).replace(/\?(\d+)?/g, (_, explicit) => {
    index = explicit ? Number(explicit) : index + 1;
    return '$' + index;
  }).replace(/\bMIN\(/g, 'LEAST(')
    .replace(/\buser\b/g, '"user"')
    .replace(/\b(family_agenda|pin_sessions|pin_attempts)\b/g, 'agenda.$1');
  return { text, values };
}

export function database(pool) {
  return {
    prepare(query) {
      return {
        query, values: [],
        bind(...values) { this.values = values; return this; },
        async first() { return (await pool.query(compile(this.query, this.values))).rows[0] ?? null; },
        async all() { return { results: (await pool.query(compile(this.query, this.values))).rows }; },
        async run() { return { meta: { changes: (await pool.query(compile(this.query, this.values))).rowCount } }; }
      };
    },
    async batch(statements) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = [];
        for (const statement of statements) {
          const response = await client.query(compile(statement.query, statement.values));
          result.push({ meta: { changes: response.rowCount } });
        }
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    }
  };
}

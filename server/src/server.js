import { createApp } from './app.js';
import { getDb, initializeSchema } from './db/connection.js';
import { seedDatabase } from './db/seed.js';

const PORT = Number(process.env.PORT || 4000);

const db = getDb();
initializeSchema(db);
seedDatabase(db);

const app = createApp(db);

app.listen(PORT, () => {
  console.log(`Digital Wallet API listening on http://localhost:${PORT}`);
});

import { buildApp } from './app.js';
import { migrate } from '../scripts/migrate.js';

await migrate();
const app = buildApp();
await app.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' });

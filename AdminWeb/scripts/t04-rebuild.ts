import { createPilotDirectoryWriter } from '../src/features/admin/services/pilotDirectoryWriter.ts';
import { openT04Admin } from './t04-session.ts';

if (process.argv.length !== 2) throw new Error('La reconstrucción T04 solo acepta el entorno local fijo.');
const { db, auth, close } = await openT04Admin();
try {
  const writer = createPilotDirectoryWriter(db, () => auth.currentUser?.uid);
  const result = await writer.rebuild();
  console.log(JSON.stringify(result, null, 2));
} finally {
  await close();
}

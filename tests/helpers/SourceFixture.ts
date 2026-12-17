import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

export async function createSourceFixture(prefix: string, sources: Readonly<Record<string, string>>) {
  const repositoryRoot = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const cleanup = () => fs.rm(repositoryRoot, { recursive: true, force: true });
  try {
    for (const [file, content] of Object.entries(sources)) {
      const destination = path.join(repositoryRoot, file);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, content, 'utf8');
    }
    return { repositoryRoot, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

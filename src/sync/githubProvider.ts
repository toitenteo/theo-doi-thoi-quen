import { base64ToUtf8, utf8ToBase64 } from './mergeEngine';

export interface GitHubSyncConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  autoSync: boolean;
  syncMedia?: boolean;
}

export interface RemoteCommitSummary {
  sha: string;
  message: string;
  date: string;
}

export interface RemoteTreeState {
  commitSha: string | null;
  treeSha: string | null;
  files: Record<string, string>; // path -> blob sha
}

export interface SyncProvider {
  testConnection(): Promise<{ ok: boolean; repoFullName?: string; isPrivate?: boolean; error?: string }>;
  getRemoteTree(): Promise<RemoteTreeState>;
  readBlobText(blobSha: string): Promise<string>;
  readBlobBase64?(blobSha: string): Promise<string>;
  commitFiles(
    parentCommitSha: string | null,
    baseTreeSha: string | null,
    files: Record<string, string>,
    message: string,
    binaryFiles?: Record<string, string>
  ): Promise<{ commitSha: string; fileShas: Record<string, string> }>;
  getRecentCommits(limit?: number): Promise<RemoteCommitSummary[]>;
}

const API_BASE = 'https://api.github.com';

export class GitHubSyncProvider implements SyncProvider {
  private readonly cfg: GitHubSyncConfig;

  constructor(config: GitHubSyncConfig) {
    this.cfg = {
      ...config,
      owner: config.owner.trim(),
      repo: config.repo.trim(),
      branch: config.branch.trim() || 'main',
      token: config.token.trim(),
    };
  }

  private headers(hasBody = false): Record<string, string> {
    const hdrs: Record<string, string> = {
      Authorization: `Bearer ${this.cfg.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (hasBody) {
      hdrs['Content-Type'] = 'application/json';
    }
    return hdrs;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        ...this.headers(Boolean(init?.body)),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { message?: string };
        if (body.message) detail = `${res.status}: ${body.message}`;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(detail);
    }
    return (await res.json()) as T;
  }

  async testConnection(): Promise<{
    ok: boolean;
    repoFullName?: string;
    isPrivate?: boolean;
    error?: string;
  }> {
    try {
      const repo = await this.request<{
        full_name: string;
        private: boolean;
        permissions?: { push?: boolean };
      }>(`/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`);
      if (repo.permissions && repo.permissions.push === false) {
        return {
          ok: false,
          repoFullName: repo.full_name,
          isPrivate: repo.private,
          error: 'Token hiện tại chỉ có quyền đọc (Read). Vui lòng bật quyền Contents: Read & Write.',
        };
      }
      return {
        ok: true,
        repoFullName: repo.full_name,
        isPrivate: repo.private,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể kết nối GitHub',
      };
    }
  }

  async getRemoteTree(): Promise<RemoteTreeState> {
    const base = `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`;
    try {
      const ref = await this.request<{ object: { sha: string } }>(
        `${base}/git/ref/heads/${encodeURIComponent(this.cfg.branch)}?_ts=${Date.now()}`
      );
      const commitSha = ref.object.sha;
      const commit = await this.request<{ tree: { sha: string } }>(
        `${base}/git/commits/${commitSha}`
      );
      const tree = await this.request<{
        sha: string;
        tree: { path: string; type: string; sha: string }[];
      }>(`${base}/git/trees/${commit.tree.sha}?recursive=1`);

      const files: Record<string, string> = {};
      for (const node of tree.tree) {
        if (node.type === 'blob') {
          files[node.path] = node.sha;
        }
      }
      return { commitSha, treeSha: commit.tree.sha, files };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Empty repository (409) or branch doesn't exist yet (404)
      if (msg.startsWith('404:') || msg.startsWith('409:')) {
        return { commitSha: null, treeSha: null, files: {} };
      }
      throw err;
    }
  }

  async readBlobText(blobSha: string): Promise<string> {
    const base = `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`;
    const blob = await this.request<{ content: string; encoding: string }>(
      `${base}/git/blobs/${blobSha}`
    );
    if (blob.encoding === 'base64') {
      return base64ToUtf8(blob.content);
    }
    return blob.content;
  }

  async readBlobBase64(blobSha: string): Promise<string> {
    const base = `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`;
    const blob = await this.request<{ content: string; encoding: string }>(
      `${base}/git/blobs/${blobSha}`
    );
    return blob.content.replace(/\s+/g, '');
  }

  async commitFiles(
    parentCommitSha: string | null,
    baseTreeSha: string | null,
    files: Record<string, string>,
    message: string,
    binaryFiles?: Record<string, string>
  ): Promise<{ commitSha: string; fileShas: Record<string, string> }> {
    const base = `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`;
    const paths = Object.keys(files);
    const binaryPaths = Object.keys(binaryFiles ?? {});

    // If repository is completely empty, bootstrap initial commit via Contents API first
    let currentParent = parentCommitSha;
    let currentBaseTree = baseTreeSha;
    const fileShas: Record<string, string> = {};

    if (!currentParent) {
      const bootstrapPath = files['manifest.json'] ? 'manifest.json' : paths[0];
      if (bootstrapPath) {
        const initRes = await this.request<{
          commit: { sha: string; tree: { sha: string } };
          content: { sha: string };
        }>(`${base}/contents/${bootstrapPath}`, {
          method: 'PUT',
          body: JSON.stringify({
            message: 'chore: initialize BuJoHabit data repo',
            content: utf8ToBase64(files[bootstrapPath]),
            branch: this.cfg.branch,
          }),
        });
        currentParent = initRes.commit.sha;
        currentBaseTree = initRes.commit.tree.sha;
        fileShas[bootstrapPath] = initRes.content.sha;
        if (paths.length === 1 && binaryPaths.length === 0) {
          return { commitSha: currentParent, fileShas };
        }
      }
    }

    // Create blobs for every changed text shard file
    const treeEntries: { path: string; mode: string; type: string; sha: string }[] = [];
    for (const filePath of paths) {
      const blobRes = await this.request<{ sha: string }>(`${base}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({
          content: utf8ToBase64(files[filePath]),
          encoding: 'base64',
        }),
      });
      fileShas[filePath] = blobRes.sha;
      treeEntries.push({
        path: filePath,
        mode: '100644',
        type: 'blob',
        sha: blobRes.sha,
      });
    }

    // Create blobs for binary media files (already base64 encoded)
    if (binaryFiles) {
      for (const filePath of binaryPaths) {
        const blobRes = await this.request<{ sha: string }>(`${base}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({
            content: binaryFiles[filePath],
            encoding: 'base64',
          }),
        });
        fileShas[filePath] = blobRes.sha;
        treeEntries.push({
          path: filePath,
          mode: '100644',
          type: 'blob',
          sha: blobRes.sha,
        });
      }
    }

    // Build new Git Tree & single Atomic Commit
    const newTree = await this.request<{ sha: string }>(`${base}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({
        base_tree: currentBaseTree,
        tree: treeEntries,
      }),
    });

    const newCommit = await this.request<{ sha: string }>(`${base}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message,
        tree: newTree.sha,
        parents: [currentParent],
      }),
    });

    await this.request(`${base}/git/refs/heads/${encodeURIComponent(this.cfg.branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommit.sha,
        force: false,
      }),
    });

    return { commitSha: newCommit.sha, fileShas };
  }

  async getRecentCommits(limit = 6): Promise<RemoteCommitSummary[]> {
    const base = `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`;
    try {
      const rows = await this.request<
        { sha: string; commit: { message: string; author?: { date?: string } } }[]
      >(`${base}/commits?sha=${encodeURIComponent(this.cfg.branch)}&per_page=${limit}&_ts=${Date.now()}`);
      return rows.map((r) => ({
        sha: r.sha.slice(0, 7),
        message: r.commit.message,
        date: r.commit.author?.date ?? '',
      }));
    } catch {
      return [];
    }
  }
}

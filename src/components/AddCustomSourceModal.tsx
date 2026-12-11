import { useState } from 'react';
import { Github, Loader2, Plus, X } from 'lucide-react';
import type { SourceDefinition } from '../types';
import { parseGitHubRepoUrl } from '../utils/githubSource';

interface AddCustomSourceModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingSources: SourceDefinition[];
  onAddLocalSource: (source: SourceDefinition) => void;
}

export function AddCustomSourceModal({
  isOpen,
  onClose,
  existingSources,
  onAddLocalSource,
}: AddCustomSourceModalProps) {
  const [repoInput, setRepoInput] = useState('');
  const [customName, setCustomName] = useState('');
  const [defaultBucket, setDefaultBucket] = useState<'proxy' | 'game' | 'auto'>('auto');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const parsedPreview = parseGitHubRepoUrl(repoInput);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = parseGitHubRepoUrl(repoInput);
    if (!parsed) {
      setError('Enter a valid GitHub link like https://github.com/owner/repo or owner/repo.');
      return;
    }

    const duplicate = existingSources.find(
      (s) =>
        s.repoUrl.toLowerCase() === parsed.repoUrl.toLowerCase() ||
        s.id.toLowerCase() === parsed.id.toLowerCase(),
    );
    if (duplicate) {
      setError(`${duplicate.name} (${parsed.fullName}) is already in your sources list.`);
      return;
    }

    setIsSubmitting(true);
    try {
      let name = customName.trim().slice(0, 80) || parsed.defaultName;
      let tagline = parsed.defaultTagline;
      let description = parsed.defaultDescription;
      let bucket: 'proxy' | 'game' = defaultBucket === 'game' ? 'game' : 'proxy';

      try {
        const res = await fetch('/api/sources/inspect-github', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repoUrl: parsed.repoUrl }),
        });
        if (res.ok) {
          const meta = (await res.json()) as {
            name?: string;
            tagline?: string;
            description?: string;
            defaultBucket?: 'proxy' | 'game';
          };
          if (!customName.trim() && meta.name) {
            name = meta.name.slice(0, 80);
          }
          if (meta.tagline) tagline = meta.tagline.slice(0, 140);
          if (meta.description) description = meta.description.slice(0, 400);
          if (defaultBucket === 'auto' && (meta.defaultBucket === 'game' || meta.defaultBucket === 'proxy')) {
            bucket = meta.defaultBucket;
          }
        }
      } catch {
        // Fallback silently to parsed GitHub URL defaults
      }

      onAddLocalSource({
        id: parsed.id,
        name,
        repoUrl: parsed.repoUrl,
        tagline: `${parsed.fullName} · Saved Locally`.slice(0, 140),
        description,
        origin: 'local',
        defaultBucket: bucket,
        owner: parsed.owner,
        repo: parsed.repo,
      });

      setRepoInput('');
      setCustomName('');
      setDefaultBucket('auto');
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-custom-source-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2">
            <Github className="h-4 w-4 text-slate-900" aria-hidden="true" />
            <h2
              id="add-custom-source-title"
              className="font-display text-sm font-bold text-slate-900"
            >
              Add Custom GitHub Source
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          <p className="text-xs leading-relaxed text-slate-600">
            Paste any GitHub repository link below. Repo details are fetched automatically and
            saved locally in your browser so you can pull README mirrors, active forks, and
            matching whole-web links right away.
          </p>

          <div>
            <label
              htmlFor="custom-github-url"
              className="mb-1.5 block text-xs font-semibold text-slate-800"
            >
              GitHub Repository Link
            </label>
            <input
              id="custom-github-url"
              type="text"
              autoFocus
              required
              value={repoInput}
              onChange={(e) => {
                setRepoInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder="https://github.com/owner/repo"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/15"
            />
            {parsedPreview && (
              <p className="mt-1.5 text-[11px] text-emerald-700">
                Detected repository:{' '}
                <span className="font-mono font-semibold">{parsedPreview.fullName}</span>
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="custom-source-name"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Display Name <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="custom-source-name"
                type="text"
                maxLength={80}
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={parsedPreview ? parsedPreview.defaultName : 'Auto from repo'}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <div>
              <label
                htmlFor="custom-source-bucket"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Category
              </label>
              <select
                id="custom-source-bucket"
                value={defaultBucket}
                onChange={(e) =>
                  setDefaultBucket(e.target.value as 'proxy' | 'game' | 'auto')
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="auto">Auto-detect from GitHub</option>
                <option value="proxy">Proxy / Unblocker</option>
                <option value="game">Unblocked Games</option>
              </select>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !repoInput.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Adding Source...</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Auto-Add Locally</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import DirectoryRow, { type DirectoryBadge } from './DirectoryRow';
import DirectorySection from './DirectorySection';
import FilterChips, { type FilterChipOption } from './FilterChips';
import styles from './directory-browser.module.css';

export interface BrowseItem {
  key: string;
  installed: boolean;
  categories: string[];
  searchText: string;
  icon: React.ReactNode;
  title: string;
  description?: string;
  meta?: string;
  badges?: DirectoryBadge[];
  statusClass?: string;
  statusLabel?: string;
  onClick: () => void;
}

const POPULAR_LIMIT = 10;
const CATEGORY_CHIP_LIMIT = 7;
const PLUGIN_PAGE_SIZE = 50;

// Composite: Claude-style browse view. With no search/filter it shows a
// "Your …" section followed by a "Popular/Available" section (each with a
// Show all link); any search, chip or Show all collapses to one results list.
// Owns only local UI state (chip + expanded); data and actions come in as items.
export default function DirectoryBrowse({
  items,
  search,
  kind,
  emptyLabel,
}: {
  items: BrowseItem[];
  search: string;
  kind: 'connectors' | 'plugins';
  emptyLabel: string;
}) {
  const t = useTranslations('mcpManager');
  const [chip, setChip] = useState('all');
  const [expanded, setExpanded] = useState<'yours' | 'rest' | null>(null);
  const [pageSelection, setPageSelection] = useState({ key: '', index: 0 });

  const chips = useMemo((): FilterChipOption[] => {
    const installedCount = items.filter((item) => item.installed).length;
    const base: FilterChipOption[] = [
      { id: 'all', label: t('filterAll'), count: items.length },
      { id: 'installed', label: t('filterInstalled'), count: installedCount },
    ];
    const withAvailable = kind === 'plugins'
      ? [...base, { id: 'available', label: t('filterAvailable'), count: items.length - installedCount }]
      : base;
    const tally = new Map<string, number>();
    for (const item of items) for (const c of item.categories) tally.set(c, (tally.get(c) || 0) + 1);
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, CATEGORY_CHIP_LIMIT);
    return [...withAvailable, ...top.map(([id, count]) => ({ id: `cat:${id}`, label: id, count }))];
  }, [items, kind, t]);

  const q = search.trim().toLowerCase();
  const filtered = useMemo(() => items.filter((item) => {
    if (q && !item.searchText.includes(q)) return false;
    if (chip === 'installed') return item.installed;
    if (chip === 'available') return !item.installed;
    if (chip.startsWith('cat:')) return item.categories.includes(chip.slice(4));
    return true;
  }), [items, q, chip]);

  const renderRow = (item: BrowseItem) => (
    <DirectoryRow
      key={item.key}
      icon={item.icon}
      title={item.title}
      description={item.description}
      meta={item.meta}
      badges={item.badges}
      statusClass={item.statusClass}
      statusLabel={item.statusLabel}
      onClick={item.onClick}
    />
  );

  const showAllLabel = t('showAll');
  const yours = filtered.filter((item) => item.installed);
  const rest = filtered.filter((item) => !item.installed);
  const sectioned = !q && chip === 'all' && expanded === null;
  const yoursTitle = kind === 'plugins' ? t('yourPlugins') : t('yourConnectors');
  const restTitle = kind === 'plugins' ? t('availablePlugins') : t('popularConnectors');
  const sectionItems = !q && chip === 'all' && expanded === 'rest' ? rest
    : !q && chip === 'all' && expanded === 'yours' ? yours : filtered;
  const pageKey = JSON.stringify([q, chip, expanded]);
  const pageCount = Math.ceil(sectionItems.length / PLUGIN_PAGE_SIZE);
  const pageIndex = pageSelection.key === pageKey ? Math.min(pageSelection.index, Math.max(pageCount - 1, 0)) : 0;
  const pageItems = kind === 'plugins'
    ? sectionItems.slice(pageIndex * PLUGIN_PAGE_SIZE, (pageIndex + 1) * PLUGIN_PAGE_SIZE)
    : sectionItems;
  const initialYours = kind === 'plugins' ? yours.slice(0, PLUGIN_PAGE_SIZE) : yours;

  return (
    <div className={styles.browse}>
      <FilterChips
        options={chips}
        value={chip}
        onChange={(id) => { setChip(id); setExpanded(null); }}
        ariaLabel={t('filterBy')}
      />
      {filtered.length === 0 ? (
        <div className={styles.empty}>{emptyLabel}</div>
      ) : sectioned ? (
        <>
          {yours.length > 0 && (
            <DirectorySection
              title={yoursTitle}
              showAllLabel={yours.length > initialYours.length ? showAllLabel : undefined}
              onShowAll={yours.length > initialYours.length ? () => setExpanded('yours') : undefined}
            >
              {initialYours.map(renderRow)}
            </DirectorySection>
          )}
          {rest.length > 0 && (
            <DirectorySection
              title={restTitle}
              columns={2}
              showAllLabel={rest.length > POPULAR_LIMIT ? showAllLabel : undefined}
              onShowAll={rest.length > POPULAR_LIMIT ? () => setExpanded('rest') : undefined}
            >
              {rest.slice(0, POPULAR_LIMIT).map(renderRow)}
            </DirectorySection>
          )}
        </>
      ) : (
        <>
          <DirectorySection
            title={q || chip !== 'all' ? t('results', { count: filtered.length }) : expanded === 'yours' ? yoursTitle : restTitle}
            columns={2}
          >
            {pageItems.map(renderRow)}
          </DirectorySection>
          {kind === 'plugins' && pageCount > 1 && (
            <div className={styles.pagination}>
              <button type="button" className="mcp-btn mcp-btn-sm" disabled={pageIndex === 0}
                onClick={() => setPageSelection({ key: pageKey, index: pageIndex - 1 })}>
                {t('pluginPrevPage')}
              </button>
              <span role="status">{t('pluginPagePosition', { current: pageIndex + 1, total: pageCount })}</span>
              <button type="button" className="mcp-btn mcp-btn-sm" disabled={pageIndex === pageCount - 1}
                onClick={() => setPageSelection({ key: pageKey, index: pageIndex + 1 })}>
                {t('pluginNextPage')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

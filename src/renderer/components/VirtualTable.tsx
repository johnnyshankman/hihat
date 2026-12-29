import React, { useRef, useEffect, useCallback } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
  type OnChangeFn,
  type VisibilityState,
  type Row,
  type Table,
  type FilterFn,
  type ColumnSizingState,
} from '@tanstack/react-table';
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import Menu from '@mui/material/Menu';
import Divider from '@mui/material/Divider';
import MenuItem from '@mui/material/MenuItem';
import Box from '@mui/material/Box';
import ListItemText from '@mui/material/ListItemText';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import useTrackListKeyboard, {
  scrollRowIntoView,
  trackRowId,
  type MenuTrigger,
  type SelectModifiers,
} from '../hooks/useTrackListKeyboard';
import { useSettingsAndPlaybackStore } from '../stores';
import { isMenuKey } from '../utils/keyboard';
import { STATIC_ROW_HEIGHT, type TableData } from '../utils/tableConfig';
import startTrackDrag from '../utils/trackDrag';
import { matchesSearch } from '../utils/trackFilters';
import useTableThemeVars from '../styles/useTableThemeVars';
import '../styles/virtualTable.css';

const globalFilterFn: FilterFn<TableData> = (row, _columnId, filterValue) =>
  matchesSearch(row.original, String(filterValue));

interface VirtualTableProps {
  browserPanel?: React.ReactNode;
  columnOrder?: string[];
  columns: ColumnDef<TableData>[];
  columnVisibility: VisibilityState;
  data: TableData[];
  emptyState: React.ReactNode;
  getRowClassName: (row: Row<TableData>, index: number) => string;
  globalFilter: string;
  initialColumnSizing?: ColumnSizingState;
  onColumnOrderChange?: (newOrder: string[]) => void;
  onColumnSizingPersist?: (sizing: ColumnSizingState) => void;
  onColumnVisibilityChange: (columnId: string, visible: boolean) => void;
  onRowClick: (
    row: Row<TableData>,
    index: number,
    modifiers: SelectModifiers,
  ) => void;
  onRowContextMenu: (
    row: Row<TableData>,
    index: number,
    trigger: MenuTrigger,
  ) => void;
  onRowDoubleClick: (row: Row<TableData>, index: number) => void;
  onRowDragStart?: (trackId: string, selectedIds: string[]) => string[];
  onSelectAll: () => void;
  onSortingChange: OnChangeFn<SortingState>;
  /** The current song, if it's playing from this list. */
  playingTrackId?: string;
  selectedTrackIds: string[];
  sorting: SortingState;
  tableRef?: React.MutableRefObject<Table<TableData> | null>;
  toolbar: React.ReactNode;
  virtualizerRef?: React.MutableRefObject<Virtualizer<
    HTMLDivElement,
    Element
  > | null>;
}

export default function VirtualTable({
  browserPanel,
  columnOrder,
  columns,
  columnVisibility,
  data,
  emptyState,
  getRowClassName,
  globalFilter,
  initialColumnSizing,
  onColumnOrderChange,
  onColumnSizingPersist,
  onColumnVisibilityChange,
  onRowClick,
  onRowContextMenu,
  onRowDoubleClick,
  onRowDragStart,
  onSelectAll,
  onSortingChange,
  playingTrackId,
  selectedTrackIds,
  sorting,
  tableRef,
  toolbar,
  virtualizerRef,
}: VirtualTableProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const theadRef = useRef<HTMLTableSectionElement>(null);
  const isResizingRef = useRef(false);
  const paused = useSettingsAndPlaybackStore((state) => state.paused);

  // Track container width for filler column
  const [containerWidth, setContainerWidth] = React.useState(0);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return undefined;
    const observer = new ResizeObserver((entries) => {
      entries.forEach((entry) => {
        setContainerWidth(entry.contentRect.width);
      });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Column sizing state for resizing
  const [columnSizing, setColumnSizing] = React.useState<ColumnSizingState>(
    () => initialColumnSizing || {},
  );

  // Saved widths can arrive after mount (settings and tracks load in
  // parallel at boot). Adopt them when they change, and don't echo the
  // adopted widths back as a persist.
  const initialSizingKey = JSON.stringify(initialColumnSizing || {});
  const seededSizingKey = useRef(initialSizingKey);
  const skipNextPersist = useRef(true);
  useEffect(() => {
    if (initialSizingKey === seededSizingKey.current) return;
    seededSizingKey.current = initialSizingKey;
    if (initialSizingKey === JSON.stringify(columnSizing)) return;
    skipNextPersist.current = true;
    setColumnSizing(JSON.parse(initialSizingKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSizingKey]);

  // Debounced persistence of column sizing
  useEffect(() => {
    if (skipNextPersist.current) {
      skipNextPersist.current = false;
      return undefined;
    }
    if (!onColumnSizingPersist) return undefined;

    const timer = setTimeout(() => {
      onColumnSizingPersist(columnSizing);
    }, 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnSizing]);

  // Build visibility state with trackNumber always hidden
  const visibilityState: VisibilityState = {
    ...columnVisibility,
    trackNumber: false,
  };

  const table = useReactTable({
    data,
    columns,
    state: {
      sorting,
      globalFilter,
      columnVisibility: visibilityState,
      columnSizing,
      columnOrder: columnOrder || undefined,
    },
    onSortingChange,
    onColumnSizingChange: setColumnSizing,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn,
    columnResizeMode: 'onChange',
    columnResizeDirection: 'ltr',
  });

  const { rows } = table.getRowModel();

  // Tables that mount empty (cold-boot load, first scan) fade their rows
  // in when data lands. Tables that mount with rows, e.g. on a view
  // switch, appear immediately.
  const mountedEmptyRef = useRef(rows.length === 0);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => STATIC_ROW_HEIGHT,
    overscan: 20,
  });

  // Expose table and virtualizer instances to parent via refs
  useEffect(() => {
    if (virtualizerRef) {
      virtualizerRef.current = virtualizer;
    }
  }, [virtualizer, virtualizerRef]);

  useEffect(() => {
    if (tableRef) {
      tableRef.current = table;
    }
  });

  useTableThemeVars();

  const virtualItems = virtualizer.getVirtualItems();

  // useMemo: O(n) over every song.
  const trackIds = React.useMemo(
    () => rows.map((row) => row.original.id),
    [rows],
  );
  const selectedIdSet = new Set(selectedTrackIds);
  const { activateTrack, activeId, handleFocus, handleKeyDown } =
    useTrackListKeyboard({
      containerRef: scrollContainerRef,
      onOpenMenu: (trackId, trigger) => {
        const index = trackIds.indexOf(trackId);
        onRowContextMenu(rows[index], index, trigger);
      },
      onPlay: (trackId) => {
        const index = trackIds.indexOf(trackId);
        onRowDoubleClick(rows[index], index);
      },
      onSelect: (trackId, modifiers) => {
        const index = trackIds.indexOf(trackId);
        onRowClick(rows[index], index, modifiers);
      },
      onSelectAll,
      revealTrack: (trackId) => {
        if (!scrollContainerRef.current) return;
        scrollRowIntoView(
          scrollContainerRef.current,
          trackIds.indexOf(trackId) * STATIC_ROW_HEIGHT,
          theadRef.current?.offsetHeight,
        );
      },
      selectedTrackIds: selectedIdSet,
      trackIds,
    });
  const isActiveRendered = virtualItems.some(
    ({ index }) => trackIds[index] === activeId,
  );

  // Compute top/bottom spacer heights for virtualization
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? virtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end
      : 0;

  // Drag-and-drop column reorder state
  const [dragColumnId, setDragColumnId] = React.useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = React.useState<string | null>(null);
  const isDraggingRef = useRef(false);

  // Header right-click menu, and the column it was opened on
  const [headerMenuPos, setHeaderMenuPos] = React.useState<{
    top: number;
    left: number;
  } | null>(null);
  // Outlives the menu, so its text doesn't change while it animates out.
  const [headerMenuColumnId, setHeaderMenuColumnId] = React.useState('');

  // Header sort handler
  const handleHeaderClick = useCallback(
    (columnId: string) => {
      if (isResizingRef.current || isDraggingRef.current) return;
      const currentSort = sorting.find((s) => s.id === columnId);
      if (!currentSort) {
        onSortingChange([{ id: columnId, desc: false }]);
      } else if (!currentSort.desc) {
        onSortingChange([{ id: columnId, desc: true }]);
      } else {
        onSortingChange([{ id: columnId, desc: false }]);
      }
    },
    [sorting, onSortingChange],
  );

  const openHeaderMenu = (columnId: string, top: number, left: number) => {
    setHeaderMenuColumnId(columnId);
    setHeaderMenuPos({ top, left });
  };

  const handleCloseHeaderMenu = useCallback(() => {
    setHeaderMenuPos(null);
  }, []);

  /** Put a column where another one is now, moving that one along. */
  const moveColumn = (columnId: string, targetId: string) => {
    if (columnId === targetId || !onColumnOrderChange) return;
    // Not `columnOrder`: an order saved before a column existed doesn't
    // include it.
    const newOrder = table.getAllLeafColumns().map((c) => c.id);
    const fromIndex = newOrder.indexOf(columnId);
    const toIndex = newOrder.indexOf(targetId);
    newOrder.splice(toIndex, 0, newOrder.splice(fromIndex, 1)[0]);
    onColumnOrderChange(newOrder);
  };

  // Columns available for visibility toggling (exclude trackNumber)
  const hideableColumns = React.useMemo(
    () =>
      columns.filter((col) => {
        const id =
          (col as { accessorKey?: string }).accessorKey ||
          (col as { id?: string }).id ||
          '';
        return id !== 'trackNumber';
      }),
    [columns],
  );

  // Get all header groups
  const headerGroups = table.getHeaderGroups();

  // Calculate total column width for the table
  const totalColumnWidth = table
    .getVisibleFlatColumns()
    .reduce((sum, col) => sum + col.getSize(), 0);

  // Filler column width to extend row backgrounds to container edge
  const fillerWidth = Math.max(0, containerWidth - totalColumnWidth);

  // Number of visible columns (for spacer colSpan)
  const visibleColumns = table.getVisibleLeafColumns();
  const visibleColumnCount = visibleColumns.length;

  // The column with the speaker icon that marks the current song.
  const markerColumnId = (
    visibleColumns.find((c) => c.id === 'title') ?? visibleColumns[0]
  )?.id;

  // Neighbors of the column whose header menu is open
  const headerMenuIndex = visibleColumns.findIndex(
    (c) => c.id === headerMenuColumnId,
  );
  const headerMenuColumn = visibleColumns[headerMenuIndex];
  const columnToLeft = visibleColumns[headerMenuIndex - 1];
  const columnToRight =
    headerMenuIndex === -1 ? undefined : visibleColumns[headerMenuIndex + 1];
  const totalColSpan = visibleColumnCount + (fillerWidth > 0 ? 1 : 0);

  // Row drag-and-drop (constant for all rows)
  const isDraggable = !!onRowDragStart;

  return (
    <div className={`vt-paper${paused ? ' vt-music-paused' : ''}`}>
      <div className="vt-toolbar">{toolbar}</div>
      {browserPanel}
      <div
        ref={scrollContainerRef}
        className="vt-container"
        data-testid="vt-container"
      >
        {rows.length > 0 ? (
          <table
            aria-activedescendant={
              activeId && isActiveRendered ? trackRowId(activeId) : undefined
            }
            aria-label="Songs"
            aria-multiselectable
            aria-rowcount={rows.length + 1}
            className={`vt-table${mountedEmptyRef.current ? ' vt-table-enter' : ''}`}
            onFocus={(e) => handleFocus(e)}
            onKeyDown={handleKeyDown}
            role="grid"
            style={{ width: Math.max(totalColumnWidth + fillerWidth, 100) }}
            tabIndex={0}
          >
            <thead ref={theadRef} className="vt-thead">
              {headerGroups.map((headerGroup) => (
                <tr key={headerGroup.id} aria-rowindex={1}>
                  {headerGroup.headers.map((header) => {
                    const sortDir = header.column.getIsSorted();
                    const isDragging = dragColumnId === header.column.id;
                    const isDropTarget =
                      dropTargetId === header.column.id &&
                      dragColumnId !== header.column.id;
                    let ariaSort: 'ascending' | 'descending' | undefined;
                    if (sortDir === 'asc') ariaSort = 'ascending';
                    else if (sortDir === 'desc') ariaSort = 'descending';
                    return (
                      <th
                        key={header.id}
                        aria-sort={ariaSort}
                        className={`vt-th${sortDir ? ' vt-th-sorted' : ''}${isDragging ? ' vt-th-dragging' : ''}${isDropTarget ? ' vt-th-drop-target' : ''}`}
                        draggable
                        onClick={() => handleHeaderClick(header.column.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openHeaderMenu(
                            header.column.id,
                            e.clientY,
                            e.clientX,
                          );
                        }}
                        onDragEnd={() => {
                          isDraggingRef.current = false;
                          setDragColumnId(null);
                          setDropTargetId(null);
                        }}
                        onDragLeave={() => {
                          setDropTargetId(null);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          setDropTargetId(header.column.id);
                        }}
                        onDragStart={(e) => {
                          if (isResizingRef.current) {
                            e.preventDefault();
                            return;
                          }
                          isDraggingRef.current = true;
                          setDragColumnId(header.column.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragColumnId) {
                            moveColumn(dragColumnId, header.column.id);
                          }
                          setDragColumnId(null);
                          setDropTargetId(null);
                        }}
                        style={{ width: header.getSize() }}
                      >
                        {/* For the keyboard and screen readers. The mouse
                            goes through to the header, which can be dragged. */}
                        <button
                          className="vt-th-content"
                          onKeyDown={(e) => {
                            if (!isMenuKey(e)) return;
                            e.preventDefault();
                            const { bottom, left } =
                              e.currentTarget.getBoundingClientRect();
                            openHeaderMenu(header.column.id, bottom, left);
                          }}
                          type="button"
                        >
                          {flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                          {sortDir && (
                            <span
                              aria-hidden="true"
                              className="vt-sort-indicator"
                            >
                              {sortDir === 'asc' ? '▲' : '▼'}
                            </span>
                          )}
                        </button>
                        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
                        <div
                          className="hihat-resize-handle vt-th-resize-handle"
                          data-resizing={
                            header.column.getIsResizing() ? '' : undefined
                          }
                          draggable={false}
                          onDoubleClick={() => header.column.resetSize()}
                          onDragStart={(e) => e.preventDefault()}
                          onMouseDown={(e) => {
                            isResizingRef.current = true;
                            document.addEventListener(
                              'mouseup',
                              () => {
                                setTimeout(() => {
                                  isResizingRef.current = false;
                                }, 0);
                              },
                              { once: true },
                            );
                            header.getResizeHandler()(e);
                          }}
                          onTouchStart={header.getResizeHandler()}
                        />
                      </th>
                    );
                  })}
                  {fillerWidth > 0 && (
                    /* eslint-disable-next-line jsx-a11y/control-has-associated-label */
                    <th
                      className="vt-th vt-th-filler"
                      style={{ width: fillerWidth }}
                    />
                  )}
                </tr>
              ))}
            </thead>
            <tbody>
              {paddingTop > 0 && (
                <tr aria-hidden="true">
                  {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                  <td
                    colSpan={totalColSpan}
                    style={{ height: paddingTop, padding: 0, border: 'none' }}
                  />
                </tr>
              )}
              {virtualItems.map((virtualRow) => {
                const row = rows[virtualRow.index];
                const isPlaying = row.original.id === playingTrackId;
                const isActive = row.original.id === activeId;
                return (
                  <tr
                    key={row.id}
                    aria-current={isPlaying || undefined}
                    aria-rowindex={virtualRow.index + 2}
                    aria-selected={selectedIdSet.has(row.original.id)}
                    className={`${getRowClassName(row, virtualRow.index)}${isActive ? ' vt-row-active' : ''}`}
                    data-track-id={row.original.id}
                    draggable={isDraggable || undefined}
                    id={trackRowId(row.original.id)}
                    onClick={(e) => {
                      activateTrack(row.original.id);
                      onRowClick(row, virtualRow.index, e);
                    }}
                    onContextMenu={(e) => {
                      activateTrack(row.original.id);
                      onRowContextMenu(row, virtualRow.index, e);
                    }}
                    onDoubleClick={() =>
                      onRowDoubleClick(row, virtualRow.index)
                    }
                    onDragStart={
                      isDraggable
                        ? (e) => {
                            const ids = onRowDragStart!(
                              row.original.id,
                              selectedTrackIds,
                            );
                            startTrackDrag(e, ids, row.original.title);
                          }
                        : undefined
                    }
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className="vt-td"
                        style={{ width: cell.column.getSize() }}
                      >
                        {isPlaying && cell.column.id === markerColumnId && (
                          <VolumeUpIcon className="vt-playing-icon" />
                        )}
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </td>
                    ))}
                    {fillerWidth > 0 && (
                      /* eslint-disable-next-line jsx-a11y/control-has-associated-label */
                      <td
                        className="vt-td vt-td-filler"
                        style={{ width: fillerWidth }}
                      />
                    )}
                  </tr>
                );
              })}
              {paddingBottom > 0 && (
                <tr aria-hidden="true">
                  {/* eslint-disable-next-line jsx-a11y/control-has-associated-label */}
                  <td
                    colSpan={totalColSpan}
                    style={{
                      height: paddingBottom,
                      padding: 0,
                      border: 'none',
                    }}
                  />
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          emptyState
        )}
      </div>
      <Menu
        anchorPosition={
          headerMenuPos
            ? { top: headerMenuPos.top, left: headerMenuPos.left }
            : undefined
        }
        anchorReference="anchorPosition"
        onClose={handleCloseHeaderMenu}
        open={headerMenuPos !== null}
        slotProps={{
          list: {
            'aria-label': `${headerMenuColumn?.columnDef.header} column`,
          },
        }}
      >
        <MenuItem
          dense
          disabled={!columnToLeft}
          onClick={() => {
            moveColumn(headerMenuColumnId, columnToLeft.id);
            handleCloseHeaderMenu();
          }}
        >
          Move Left
        </MenuItem>
        <MenuItem
          dense
          disabled={!columnToRight}
          onClick={() => {
            if (columnToRight) moveColumn(headerMenuColumnId, columnToRight.id);
            handleCloseHeaderMenu();
          }}
        >
          Move Right
        </MenuItem>
        <MenuItem
          dense
          onClick={() => {
            headerMenuColumn?.resetSize();
            handleCloseHeaderMenu();
          }}
        >
          Reset Width
        </MenuItem>
        <Divider />
        {hideableColumns.map((col) => {
          const id =
            (col as { accessorKey?: string }).accessorKey ||
            (col as { id?: string }).id ||
            '';
          const isVisible = columnVisibility[id] !== false;
          return (
            <MenuItem
              key={id}
              aria-checked={isVisible}
              dense
              onClick={() => onColumnVisibilityChange(id, !isVisible)}
              role="menuitemcheckbox"
            >
              {/* Only a picture of a checkbox: the item itself is the control. */}
              <Box sx={{ display: 'flex', p: '9px' }}>
                {isVisible ? (
                  <CheckBoxIcon color="primary" fontSize="small" />
                ) : (
                  <CheckBoxOutlineBlankIcon
                    fontSize="small"
                    sx={{ color: 'text.secondary' }}
                  />
                )}
              </Box>
              <ListItemText>{col.header as string}</ListItemText>
            </MenuItem>
          );
        })}
      </Menu>
    </div>
  );
}

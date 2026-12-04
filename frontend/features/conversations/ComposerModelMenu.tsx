import {useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft, Check, ChevronDown, ChevronRight} from 'lucide-react';
import Button from '../../ui/Button';
import {t} from '../../ui/i18n';
import './composer-model-menu.css';

export type ComposerModelOption = {
  model: string;
  displayName?: string;
  providerName?: string;
  supportedReasoningEfforts?: readonly {reasoningEffort: string; description?: string}[];
  disabled?: boolean;
  disabledReason?: string;
};

type Props = {
  models: readonly ComposerModelOption[];
  model: string;
  effort: string;
  disabled?: boolean;
  disabledReason?: string;
  onSelect: (model: string, effort?: string) => void;
};

const effortNames = new Map([
  ['off', '关闭思考'], ['none', '关闭思考'], ['minimal', '极低'], ['low', '低'],
  ['medium', '中'], ['high', '高'], ['xhigh', '极高'], ['max', '最大'],
]);
function effortLabel(value: string) {
  const label = effortNames.get(value);
  return label ? t(label) : value;
}
const modelLabel = (option: ComposerModelOption) => option.displayName || option.model;
const items = (menu: HTMLDivElement | null) => Array.from(menu?.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]') ?? []);
const margin = 8;
const gap = 5;

type Side = 'right' | 'left' | 'stacked';
type FocusRequest = 'selected' | 'first' | 'last' | 'effort' | {model: string};

function focusEffort(menu: HTMLDivElement | null) {
  const levels = items(menu).filter(row => row.dataset.effort !== undefined);
  (levels.find(row => row.getAttribute('aria-checked') === 'true') ?? levels[0])?.focus();
}

function placeModels(menu: HTMLDivElement, anchor: DOMRect, width: number, height: number) {
  const above = anchor.top - gap - margin;
  const below = height - margin - anchor.bottom - gap;
  const naturalHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
  const openAbove = naturalHeight <= above || above >= below;
  const room = Math.max(0, openAbove ? above : below);
  menu.style.maxHeight = `${room}px`;
  menu.style.left = `${Math.max(margin, Math.min(anchor.left, width - margin - menu.offsetWidth))}px`;
  menu.style.top = `${openAbove ? anchor.top - gap - menu.offsetHeight : anchor.bottom + gap}px`;
  menu.dataset.positioned = 'true';
}

function placeEfforts(menu: HTMLDivElement, models: HTMLDivElement, row: HTMLButtonElement, width: number, height: number): Side {
  const main = models.getBoundingClientRect();
  const anchor = row.getBoundingClientRect();
  const right = main.right + gap;
  const left = main.left - gap - menu.offsetWidth;
  const side = right + menu.offsetWidth <= width - margin ? 'right' : left >= margin ? 'left' : 'stacked';
  const x = side === 'right' ? right : side === 'left' ? left : Math.min(main.left, width - margin - menu.offsetWidth);
  const y = side === 'stacked' ? main.top : Math.max(main.top, anchor.top - menu.clientTop);
  menu.style.left = `${Math.max(margin, x)}px`;
  menu.style.top = `${Math.max(margin, Math.min(y, height - margin - menu.offsetHeight))}px`;
  menu.dataset.positioned = 'true';
  return side;
}

export default function ComposerModelMenu({models, model, effort, disabled, disabledReason, onSelect}: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const modelMenu = useRef<HTMLDivElement>(null);
  const effortMenu = useRef<HTMLDivElement>(null);
  const focusRequest = useRef<FocusRequest | null>(null);
  const hover = useRef<{id: string | null; timer: ReturnType<typeof setTimeout>} | null>(null);
  const id = useId(), modelMenuId = `${id}-models`, effortMenuId = `${id}-efforts`;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [side, setSide] = useState<Side>('right');
  const unavailable = Boolean(disabled || !models.length);
  const visible = open && !unavailable;
  const current = models.find(option => option.model === model);
  const preview = models.find(option => option.model === expanded && !option.disabled && option.supportedReasoningEfforts?.length);
  const activeModel = preview?.model;
  const stacked = Boolean(preview && side === 'stacked');
  const visibleModel = current ? modelLabel(current) : model || t('模型');
  const visibleEffort = current?.supportedReasoningEfforts?.some(option => option.reasoningEffort === effort) ? effortLabel(effort) : '';
  const label = [t('对话模型'), current?.providerName, visibleModel, visibleEffort].filter(Boolean).join(' · ');

  const cancelHover = useCallback(() => {
    if (hover.current) clearTimeout(hover.current.timer);
    hover.current = null;
  }, []);

  const close = useCallback((restoreFocus = false) => {
    cancelHover();
    focusRequest.current = null;
    setOpen(false);
    setExpanded(null);
    setSide('right');
    if (restoreFocus) trigger.current?.focus({preventScroll: true});
  }, [cancelHover]);

  useLayoutEffect(() => {
    if (!visible) {
      if (open) close();
      return;
    }
    const primary = modelMenu.current, anchor = trigger.current, secondary = effortMenu.current;
    if (!primary || !anchor) return;

    function update() {
      if (!primary || !anchor) return;
      const bounds = anchor.getBoundingClientRect(), width = window.innerWidth, height = window.innerHeight;
      if (!bounds.width || !bounds.height || bounds.right <= 0 || bounds.left >= width || bounds.bottom <= 0 || bounds.top >= height) {
        close();
        return;
      }
      placeModels(primary, bounds, width, height);
      const rows = items(primary);
      const parent = rows.find(row => row.dataset.model === activeModel);
      if (secondary && parent) {
        const next = placeEfforts(secondary, primary, parent, width, height);
        if (next !== side) {
          if (next === 'stacked') focusRequest.current = 'effort';
          setSide(next);
          return;
        }
      }
      const requested = focusRequest.current;
      if (!requested) return;
      focusRequest.current = null;
      if (requested === 'effort') {
        focusEffort(secondary);
      } else {
        const target = requested === 'last' ? rows.at(-1) : requested === 'first' ? rows[0]
          : rows.find(row => row.dataset.model === (requested === 'selected' ? model : requested.model)) ?? rows[0];
        target?.focus();
      }
    }

    update();
    const observer = new ResizeObserver(update);
    observer.observe(anchor);
    if (anchor.parentElement) observer.observe(anchor.parentElement);
    observer.observe(primary);
    if (secondary) observer.observe(secondary);
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
    };
  }, [visible, open, activeModel, side, model, close]);

  useEffect(() => {
    if (!visible) return;
    function dismissOutside(event: Event) {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !modelMenu.current?.contains(target) && !effortMenu.current?.contains(target)) close();
    }
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      cancelHover();
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [visible, cancelHover, close]);

  function openMenu(target: FocusRequest) {
    if (unavailable) return;
    focusRequest.current = target;
    setOpen(true);
  }

  function openEfforts(option: ComposerModelOption) {
    cancelHover();
    if (activeModel === option.model) {
      focusEffort(effortMenu.current);
      return;
    }
    focusRequest.current = 'effort';
    setExpanded(option.model);
  }

  function back() {
    cancelHover();
    if (activeModel) focusRequest.current = {model: activeModel};
    setExpanded(null);
    setSide('right');
  }

  function previewModel(option: ComposerModelOption, row: HTMLButtonElement) {
    const next = !option.disabled && option.supportedReasoningEfforts?.length ? option.model : null;
    if (next === (activeModel ?? null)) {
      cancelHover();
      return;
    }
    if (hover.current?.id === next) return;
    cancelHover();
    // Leave time to cross to an already open submenu without changing models.
    function expand() {
      hover.current = null;
      if (effortMenu.current?.contains(document.activeElement)) row.focus({preventScroll: true});
      setExpanded(next);
    }
    if (activeModel) hover.current = {id: next, timer: setTimeout(expand, 120)};
    else expand();
  }

  function choose(option: ComposerModelOption, level?: string) {
    if (unavailable || option.disabled) return;
    close(true);
    onSelect(option.model, level);
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>, inEfforts = false) {
    cancelHover();
    if (event.key === 'Escape' || (inEfforts && event.key === 'ArrowLeft')) {
      event.preventDefault();
      event.stopPropagation();
      if (inEfforts || preview) back();
      else close(true);
    } else if (event.key === 'Tab') {
      close(true);
    } else if (event.key === 'ArrowRight' && !inEfforts) {
      const option = models.find(value => value.model === (event.target as HTMLElement).dataset.model);
      if (option?.supportedReasoningEfforts?.length && !option.disabled) {
        event.preventDefault();
        openEfforts(option);
      }
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const rows = items(event.currentTarget);
      const index = rows.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows[next]?.focus();
    }
  }

  return <>
    <Button ref={trigger} type="button" size="sm" variant="ghost" className="composer-model-trigger"
      data-testid="composer-model" data-model={model} data-effort={effort} aria-label={label}
      aria-haspopup="menu" aria-expanded={visible} aria-controls={visible ? (stacked ? effortMenuId : modelMenuId) : undefined}
      disabled={unavailable} disabledReason={disabledReason || (!models.length ? t('暂无可用模型') : undefined)}
      onClick={() => visible ? close(true) : openMenu('selected')}
      onKeyDown={event => {
        if (!unavailable && !visible && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault();
          openMenu(event.key === 'ArrowDown' ? 'first' : 'last');
        }
      }}>
      <span className="composer-model-name">{visibleModel}</span>
      {visibleEffort && <span className="composer-model-effort">{visibleEffort}</span>}
      <ChevronDown size={13} aria-hidden="true"/>
    </Button>
    {visible && createPortal(<>
      <div ref={modelMenu} id={modelMenuId} className="composer-model-menu" data-testid="composer-model-menu"
        role="menu" aria-label={t('对话模型')} aria-hidden={stacked || undefined} inert={stacked || undefined}
        onKeyDown={event => navigate(event)} onPointerLeave={cancelHover}>
        {models.map(option => {
          const hasEfforts = Boolean(option.supportedReasoningEfforts?.length);
          const selected = option.model === model, expanded = option.model === activeModel;
          return <button data-control={hasEfforts?'row':'choice'} type="button" key={option.model} role={hasEfforts ? 'menuitem' : 'menuitemradio'} tabIndex={-1}
            data-model={option.model} aria-checked={hasEfforts ? undefined : selected}
            aria-current={hasEfforts && selected ? true : undefined} aria-disabled={option.disabled || undefined}
            aria-haspopup={hasEfforts ? 'menu' : undefined} aria-expanded={hasEfforts ? expanded : undefined}
            aria-controls={expanded ? effortMenuId : undefined}
            onPointerMove={event => { if (event.pointerType === 'mouse') previewModel(option, event.currentTarget); }}
            onClick={() => { if (!option.disabled) hasEfforts ? openEfforts(option) : choose(option); }}>
            <span className="composer-model-item-label">
              <span title={modelLabel(option)}>{modelLabel(option)}</span>
              {option.providerName && <small>{option.providerName}</small>}
              {option.disabled && option.disabledReason && <small className="composer-model-disabled-reason">{option.disabledReason}</small>}
            </span>
            {selected && <Check size={15} className="composer-model-check" aria-hidden="true"/>}
            {hasEfforts && <ChevronRight size={14} aria-hidden="true"/>}
          </button>;
        })}
      </div>
      {preview && <div ref={effortMenu} id={effortMenuId} className="composer-model-menu composer-effort-menu"
        data-testid="composer-effort" data-popup-side={side} role="menu" aria-label={t('对话推理等级') + ' · ' + modelLabel(preview)}
        onKeyDown={event => navigate(event, true)} onPointerEnter={cancelHover}>
        {stacked && <button data-control="row" type="button" role="menuitem" tabIndex={-1} onClick={back}>
          <ArrowLeft size={14} aria-hidden="true"/><span className="composer-model-item-label">{t('返回模型列表')}</span>
        </button>}
        {preview.supportedReasoningEfforts?.map(option => {
          const level = option.reasoningEffort;
          const selected = model === preview.model && effort === level;
          return <button data-control="choice" type="button" key={level} role="menuitemradio" tabIndex={-1} data-effort={level}
            aria-checked={selected} onClick={() => choose(preview, level)}>
            <span className="composer-model-item-label" title={option.description}>{effortLabel(level)}</span>
            {selected && <Check size={15} className="composer-model-check" aria-hidden="true"/>}
          </button>;
        })}
      </div>}
    </>, document.body)}
  </>;
}

import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {createPortal} from 'react-dom';
import Button from '../../ui/Button';
import {t} from '../../ui/i18n';
import './message-selection-menu.css';

function messageBody(node: Node) {
  return (node instanceof Element ? node : node.parentElement)?.closest('[data-chat-selectable-text]');
}

function readSelection(transcript: HTMLElement | null) {
  const selection = document.getSelection();
  if (!transcript || !selection || selection.isCollapsed || selection.rangeCount !== 1) return null;

  const range = selection.getRangeAt(0);
  const body = messageBody(range.startContainer);
  if (!body || body !== messageBody(range.endContainer) || !transcript.contains(body)) return null;

  return {selection, range, transcript};
}

function visibleSelectionBounds(range: Range, transcript: HTMLElement) {
  const clip = transcript.getBoundingClientRect();
  const left = Math.max(0, clip.left);
  const right = Math.min(window.innerWidth, clip.right);
  const top = Math.max(0, clip.top);
  const bottom = Math.min(window.innerHeight, clip.bottom);
  if (left >= right || top >= bottom) return null;

  let selectionRight = left;
  let selectionTop = bottom;
  let selectionBottom = top;
  for (const rect of range.getClientRects()) {
    if (rect.width <= 0 || rect.height <= 0 || rect.right <= left || rect.left >= right || rect.bottom <= top || rect.top >= bottom) continue;
    selectionRight = Math.min(right, Math.max(selectionRight, rect.right));
    selectionTop = Math.max(top, Math.min(selectionTop, rect.top));
    selectionBottom = Math.min(bottom, Math.max(selectionBottom, rect.bottom));
  }
  return selectionRight > left ? {right: selectionRight, top: selectionTop, bottom: selectionBottom} : null;
}

type Props = {
  transcriptRef: RefObject<HTMLElement | null>;
  onAdd: (text: string) => void;
};

export default function MessageSelectionMenu({transcriptRef, onAdd}: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const label = t('添加到会话');

  useEffect(() => {
    let selectingPointer: number | null = null;
    let frame: number | null = null;

    function cancelRead() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    }

    function dismiss() {
      cancelRead();
      setOpen(false);
    }

    function scheduleRead() {
      if (selectingPointer !== null || frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const current = readSelection(transcriptRef.current);
        setOpen(Boolean(current?.selection.toString().trim() && visibleSelectionBounds(current.range, current.transcript)));
      });
    }

    function selectionChanged(event: Event) {
      if (event.target === document) scheduleRead();
    }

    function startPointer(event: PointerEvent) {
      if (button.current?.contains(event.target as Node)) return;
      dismiss();
      selectingPointer = event.button === 0 && transcriptRef.current?.contains(event.target as Node) ? event.pointerId : null;
    }

    function finishPointer(event: PointerEvent) {
      if (selectingPointer !== event.pointerId) return;
      selectingPointer = null;
      if (event.type === 'pointerup') scheduleRead();
    }

    function focusChanged(event: FocusEvent) {
      const target = event.target as Node;
      if (!button.current?.contains(target) && !transcriptRef.current?.contains(target)) dismiss();
    }

    function keyDown(event: KeyboardEvent) {
      if (!button.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (document.activeElement === button.current) transcriptRef.current?.focus({preventScroll: true});
        dismiss();
      } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey &&
        (event.target === document.body || transcriptRef.current?.contains(event.target as Node))) {
        event.preventDefault();
        button.current.focus({preventScroll: true});
      }
    }

    document.addEventListener('selectionchange', selectionChanged);
    document.addEventListener('pointerdown', startPointer, true);
    document.addEventListener('pointerup', finishPointer, true);
    document.addEventListener('pointercancel', finishPointer, true);
    document.addEventListener('focusin', focusChanged);
    document.addEventListener('keydown', keyDown, true);
    return () => {
      cancelRead();
      document.removeEventListener('selectionchange', selectionChanged);
      document.removeEventListener('pointerdown', startPointer, true);
      document.removeEventListener('pointerup', finishPointer, true);
      document.removeEventListener('pointercancel', finishPointer, true);
      document.removeEventListener('focusin', focusChanged);
      document.removeEventListener('keydown', keyDown, true);
    };
  }, [transcriptRef]);

  useLayoutEffect(() => {
    const popup = button.current;
    if (!open || !popup) return;
    let frame: number | null = null;
    let lastLeft: number | undefined;
    let lastTop: number | undefined;

    // A live range can move when the pane or its contents reflow, even at a fixed window size.
    const trackPosition = () => {
      const current = readSelection(transcriptRef.current);
      const anchor = current && visibleSelectionBounds(current.range, current.transcript);
      if (!anchor) {
        popup.style.visibility = 'hidden';
        setOpen(false);
        return;
      }

      const {width, height} = popup.getBoundingClientRect();
      const margin = 8;
      const gap = 6;
      const above = anchor.top - height - gap;
      const below = anchor.bottom + gap;
      const bottomLimit = window.innerHeight - height - margin;
      const preferAbove = above >= margin || (below > bottomLimit && anchor.top >= window.innerHeight - anchor.bottom);
      const left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin));
      const top = Math.max(margin, Math.min(preferAbove ? above : below, bottomLimit));
      if (left !== lastLeft || top !== lastTop) {
        popup.style.translate = `${left}px ${top}px`;
        lastLeft = left;
        lastTop = top;
      }
      if (popup.style.visibility !== 'visible') popup.style.visibility = 'visible';
      frame = requestAnimationFrame(trackPosition);
    };
    trackPosition();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [open, transcriptRef, label]);

  function addSelection() {
    const current = readSelection(transcriptRef.current);
    setOpen(false);
    if (!current || !visibleSelectionBounds(current.range, current.transcript)) return;
    // The browser's selection text preserves the line breaks between rendered blocks.
    const text = current.selection.toString();
    if (!text.trim()) return;
    current.selection.removeAllRanges();
    onAdd(text);
  }

  if (!open) return null;
  return createPortal(
    <Button
      ref={button}
      className="chat-selection-add"
      data-testid="chat-selection-add"
      size="sm"
      onMouseDown={event => { if (event.button === 0) event.preventDefault(); }}
      onClick={addSelection}
    >
      {label}
    </Button>,
    document.body,
  );
}

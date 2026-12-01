import type {ComponentPropsWithoutRef, KeyboardEvent} from 'react';

type TabListProps = ComponentPropsWithoutRef<'div'> & {
  label: string;
  orientation?: 'horizontal' | 'vertical';
};

const tabsIn = (list: HTMLElement) =>
  Array.from(list.querySelectorAll<HTMLButtonElement>('button[role=tab]:enabled:not([aria-disabled=true])'))
    .filter(tab => tab.closest('[role=tablist]') === list && tab.getClientRects().length > 0);

// Arrow keys preview labels. Enter and Space activate the focused tab through
// its normal click handler, including panels that load on demand.
export function TabList({label, orientation = 'horizontal', children, ...props}: TabListProps) {
  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const tabs = tabsIn(event.currentTarget);
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const previous = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
    const next = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    let target: number;
    switch (event.key) {
      case previous: target = (index + tabs.length - 1) % tabs.length; break;
      case next: target = (index + 1) % tabs.length; break;
      case 'Home': target = 0; break;
      case 'End': target = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    tabs[target].focus();
  }

  return <div {...props} role="tablist" aria-label={label} aria-orientation={orientation}
    onKeyDown={moveFocus}
    onFocus={event => {
      const tabs = tabsIn(event.currentTarget);
      const focused: EventTarget = event.target;
      if (focused instanceof HTMLButtonElement && tabs.includes(focused))
        for (const tab of tabs) tab.tabIndex = tab === focused ? 0 : -1;
    }}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget))
        for (const tab of tabsIn(event.currentTarget)) tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
    }}>{children}</div>;
}

export default TabList;

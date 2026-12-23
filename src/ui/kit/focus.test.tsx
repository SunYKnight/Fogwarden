// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Dialog } from './Dialog';
import { Popover } from './Popover';

// jsdom lays nothing out: it has no ResizeObserver, and of what hides an
// element these tests need only the closed <details>.
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.checkVisibility = function (this: Element) {
    const closed = this.closest('details:not([open])');
    return closed === null || (this.matches('summary') && this.parentElement === closed);
  };
});
afterEach(cleanup);

const button = (name: string) => screen.getByRole('button', { name });

describe('Dialog', () => {
  function Page({ body }: { body: React.ReactNode }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open && (
          <Dialog title="Test" onClose={() => setOpen(false)}>
            {body}
          </Dialog>
        )}
        <button>Behind</button>
      </>
    );
  }

  it('without fields takes the focus itself, keeps Tab inside and gives the focus back', async () => {
    const user = userEvent.setup();
    render(<Page body={<p>Only text</p>} />);
    await user.click(button('Open'));
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(button('Close'));
    await user.tab();
    expect(document.activeElement).toBe(button('Close'));
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(button('Open'));
  });

  it('does not count the controls of a closed section as its last ones', async () => {
    const user = userEvent.setup();
    const body = (
      <>
        <input aria-label="Name" />
        <details>
          <summary>More</summary>
          <input aria-label="Hidden" />
        </details>
      </>
    );
    render(<Page body={body} />);
    await user.click(button('Open'));
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    screen.getByText('More').focus();
    await user.tab();
    expect(document.activeElement).toBe(button('Close'));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByText('More'));
  });
});

describe('Popover', () => {
  function Page({ typed = false, menu = false }: { typed?: boolean; menu?: boolean }) {
    return (
      <>
        <Popover
          label="Panel"
          trigger={(_, toggle) =>
            typed ? <input aria-label="Search" onChange={toggle} /> : <button onClick={toggle}>Open</button>
          }
        >
          {(close) => (
            <div role={menu ? 'menu' : undefined}>
              <button onClick={close}>First</button>
              <button>Last</button>
            </div>
          )}
        </Popover>
        <button>Elsewhere</button>
      </>
    );
  }

  it('takes the focus on open, keeps Tab inside and gives the focus back on Esc', async () => {
    const user = userEvent.setup();
    render(<Page />);
    button('Open').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    await user.tab();
    expect(document.activeElement).toBe(button('First'));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(button('Last'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button('Open'));
  });

  it('gives the focus back when a key press inside closes it', async () => {
    const user = userEvent.setup();
    render(<Page menu />);
    button('Open').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(button('First'));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(button('Open'));
  });

  it('leaves the focus where a click outside put it', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(button('Open'));
    await user.click(button('Elsewhere'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button('Elsewhere'));
  });

  it('leaves the focus in a field that opens it by typing', async () => {
    const user = userEvent.setup();
    render(<Page typed />);
    await user.type(screen.getByLabelText('Search'), 'a');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Search'));
  });
});

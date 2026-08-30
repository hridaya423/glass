# Glass toolbar

`@glass/annotate` adds Glass to a React application. A reviewer can select a rendered element, attach a note or voice instruction, and send the browser evidence to the local Glass agent.

## Install

```bash
pnpm add @glass/annotate
```

## Use

```tsx
import { GlassToolbar } from "@glass/annotate";

export function App() {
  return (
    <>
      <YourApp />
      <GlassToolbar endpoint="http://127.0.0.1:4747" />
    </>
  );
}
```

The toolbar appears at the bottom of the page. Select the element that looks wrong, save the annotation, then press Speak or hold Alt+Space to describe the fix. Glass records the selected DOM path, nearby text, accessibility data, computed styles, and source hints so the coding agent can locate the component without guessing.

The package also supports text, area, and multi-element selection; animation freezing; screenshots; callbacks; and direct session synchronization. Public types are exported from the package root.

## Develop

```bash
pnpm --filter @glass/annotate test
pnpm --filter @glass/annotate build
```

Glass began as a fork of Agentation. Licensing and attribution are recorded in the repository's `NOTICE` and `PROVENANCE.md` files.

import * as React from 'react/jsx-runtime'
import { translateProps } from '.'

/** React's JSX runtime, with texts translated on the way (see index.ts). */
export type { JSX } from 'react/jsx-runtime'
export const Fragment = React.Fragment
export const jsx: typeof React.jsx = (type, props, key) => React.jsx(type, translateProps(type, props as Record<string, unknown>), key)
export const jsxs: typeof React.jsxs = (type, props, key) => React.jsxs(type, translateProps(type, props as Record<string, unknown>), key)

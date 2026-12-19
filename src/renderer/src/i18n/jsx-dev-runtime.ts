import * as React from 'react/jsx-dev-runtime'
import { translateProps } from '.'

/** The same for development builds, which also pass source positions. */
type JsxDEV = (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => unknown
export type { JSX } from 'react/jsx-runtime'
export const Fragment = React.Fragment
export const jsxDEV: JsxDEV = (type, props, ...rest) => (React as unknown as { jsxDEV: JsxDEV }).jsxDEV(type, translateProps(type, props), ...rest)

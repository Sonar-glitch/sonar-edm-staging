# UI Theme Guide

A quick reference for our standardized button and input highlight styles used across the user app.

## Buttons

- Primary action button
  - Visual: dark fill with neon gradient border
  - Token: `primaryBtnStyle` from `components/ui/theme`
  - Example: `<button className="btn" style={primaryBtnStyle}>Submit</button>`

- Ghost/secondary button
  - Visual: dark background, subtle white border
  - Token: `ghostBtnStyle` from `components/ui/theme`
  - Example: `<button className="btn btn-sm" style={ghostBtnStyle}>Cancel</button>`

## Inputs

- Active field highlight with cyan glow
  - Helper: `inputStyle(active, name)` from `components/ui/theme`
  - Use `active` state in your component and pass the field name to compute styles.
  - Example:
    ```jsx
    const [active, setActive] = useState('title');
    <input onFocus={() => setActive('title')} style={inputStyle(active, 'title')} />
    ```

## Notes

- Prefer Tailwind utility classes for layout and typography.
- Use these inline style tokens for visual consistency of interactive elements until we migrate to a full design system.
- If you need a new token, add it to `components/ui/theme.js` and reference it here.

// Centralized UI style tokens and helpers for consistent look & feel
// Keep styles minimal and portable; prefer Tailwind utilities in markup when possible.

// Primary button: dark fill with neon gradient border and rounded pill
export const primaryBtnStyle = {
  background:
    "linear-gradient(#15151b,#15151b) padding-box, linear-gradient(135deg,#FF2A7F,#00CFFF) border-box",
  border: "1px solid transparent",
  color: "#E0E6FF",
  borderRadius: 9999,
  padding: '0.45rem 0.9rem',
  lineHeight: 1.1,
  minHeight: '2rem'
};

// Ghost button: subtle border and dark background
export const ghostBtnStyle = {
  background: "#15151F",
  border: "1px solid rgba(255,255,255,0.1)",
  color: "#DADADA",
  borderRadius: 9999,
  padding: '0.45rem 0.9rem',
  lineHeight: 1.1,
  minHeight: '2rem'
};

// Input highlight: cyan glow when active; low-key otherwise
// Usage: style={inputStyle(activeFieldName, "fieldName")}
export function inputStyle(active, name) {
  return {
    background: "#15151F",
    color: "#DADADA",
    borderColor:
      active === name ? "rgba(0,255,255,0.6)" : "rgba(0,255,255,0.2)",
    boxShadow: active === name ? "0 0 0 3px rgba(0,255,255,0.15)" : "none",
  };
}

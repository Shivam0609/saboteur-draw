/** Small typed DOM helpers. All text goes through textContent, never innerHTML. */

export function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`Missing element #${id}`);
  }
  return element as T;
}

type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className !== null) {
    element.className = className;
  }
  element.append(...children);
  return element;
}

export function colorDot(color: string): HTMLSpanElement {
  const dot = el("span", "dot");
  dot.style.background = color;
  return dot;
}

export function button(
  label: string,
  onClick: () => void,
  className: string | null = null,
): HTMLButtonElement {
  const element = el("button", className, label);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

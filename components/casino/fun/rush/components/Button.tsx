import { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost";

const STYLES: Record<Variant, string> = {
  primary: "bg-rush-accent text-rush-bg hover:opacity-90 font-bold",
  secondary: "bg-rush-panel text-rush-secondary hover:bg-rush-panel/80 font-semibold",
  ghost: "text-rush-secondary hover:text-white",
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant };

export function Button({ variant = "primary", className = "", ...rest }: Props) {
  return (
    <button
      className={`rounded-md px-4 py-2 text-sm transition-colors disabled:opacity-50 ${STYLES[variant]} ${className}`}
      {...rest}
    />
  );
}

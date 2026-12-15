export function Bar({ className }: { className: string }) {
  return <div aria-hidden="true" className={`shimmer rounded ${className}`} />;
}

/** 公開ページ共通の横幅と左右の余白 */
export function Container({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto max-w-[1040px] px-5 md:px-8 ${className}`}>
      {children}
    </div>
  );
}

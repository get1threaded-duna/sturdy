export default function Home() {
  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center px-6">
      <div className="max-w-md w-full text-center space-y-6">
        <div className="inline-block px-3 py-1 text-xs font-mono uppercase tracking-widest border border-zinc-700 rounded-full text-zinc-400">
          v0 · building in public
        </div>
        <h1 className="text-6xl font-bold tracking-tight">FORGE</h1>
        <p className="text-zinc-400 text-lg leading-relaxed">
          Photos in. Branded quote out. Before you leave the job site.
        </p>
        <div className="pt-8">
          <div className="text-xs text-zinc-500 font-mono">
            scaffold ready · phase 2 complete
          </div>
        </div>
      </div>
    </main>
  );
}

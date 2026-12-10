export default function PlusAudioWarning() {
  return (
    <div className="rounded-lg border-2 border-amber-500 bg-amber-500/10 p-4">
      <p className="text-lg font-bold">Audio upload required</p>
      <p className="mt-1 text-sm">
        Plus includes curated setlists and automatic song start points. You supply the MP3s.
        Upload your Audio Workbench ZIP to add the songs to a setlist.
      </p>
    </div>
  );
}

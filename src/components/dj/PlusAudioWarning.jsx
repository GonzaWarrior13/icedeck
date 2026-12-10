export default function PlusAudioWarning({ checkout = false }) {
  return (
    <div className="rounded-lg border-2 border-amber-500 bg-amber-500/10 p-4">
      <p className="text-lg font-bold">{checkout ? 'Some setlists require an audio upload' : 'Audio upload required'}</p>
      <p className="mt-1 text-sm">
        {checkout
          ? 'Plus includes curated setlists and automatic song start points. Catalog recordings are added automatically when available. For missing recordings, upload your Audio Workbench ZIP.'
          : 'Upload your Audio Workbench ZIP for the missing songs. DropBeats applies the saved start points.'}
      </p>
    </div>
  );
}

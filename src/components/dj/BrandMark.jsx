import React from 'react';

export default function BrandMark({ wordmark = false }) {
  return (
    <img src={wordmark ? '/dropbeats-logo.svg#wordmark' : '/dropbeats-logo.svg'} alt="DropBeats"
      width="860" height={wordmark ? 112 : 566}
      className={`block h-auto ${wordmark ? 'w-44 sm:w-52' : 'w-24 md:w-40'}`} />
  );
}

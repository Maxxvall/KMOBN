import React, { useEffect, useRef } from 'react';
import { I } from './art';

export const Dialog: React.FC<React.PropsWithChildren<{ close: () => void }>> = ({ close, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
    >
      <div className="inside">
        <button type="button" aria-label="Закрыть" className="close" onClick={close}>
          <I n="close" s={21} />
        </button>
        {children}
      </div>
    </dialog>
  );
};

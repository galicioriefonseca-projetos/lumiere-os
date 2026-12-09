/*
 * Substitui o módulo 'firebase/firestore' no app (alias no vite.config.ts).
 *
 * Reexporta o SDK inteiro e troca só as funções de escrita: com a conta demonstração
 * aberta, elas não enviam nada ao banco e apenas avisam que a ação foi simulada.
 * Fora da demonstração, chamam o SDK normalmente.
 */
import * as sdk from '@firebase/firestore';
import { isDemoSimulation, notifySimulatedAction } from './demoMode';

export * from '@firebase/firestore';

export const setDoc = ((...args: Parameters<typeof sdk.setDoc>) => {
  if (isDemoSimulation()) {
    notifySimulatedAction();
    return Promise.resolve();
  }
  return (sdk.setDoc as (...a: unknown[]) => Promise<void>)(...args);
}) as typeof sdk.setDoc;

export const updateDoc = ((...args: Parameters<typeof sdk.updateDoc>) => {
  if (isDemoSimulation()) {
    notifySimulatedAction();
    return Promise.resolve();
  }
  return (sdk.updateDoc as (...a: unknown[]) => Promise<void>)(...args);
}) as typeof sdk.updateDoc;

export const deleteDoc: typeof sdk.deleteDoc = (reference) => {
  if (isDemoSimulation()) {
    notifySimulatedAction();
    return Promise.resolve();
  }
  return sdk.deleteDoc(reference);
};

export const addDoc: typeof sdk.addDoc = (reference, data) => {
  if (isDemoSimulation()) {
    notifySimulatedAction();
    // Referência com id novo, que nunca é gravada.
    return Promise.resolve(sdk.doc(reference) as never);
  }
  return sdk.addDoc(reference, data);
};

function simulatedBatch(): sdk.WriteBatch {
  const batch = {
    set: () => batch,
    update: () => batch,
    delete: () => batch,
    commit: () => {
      notifySimulatedAction();
      return Promise.resolve();
    },
  };
  return batch as unknown as sdk.WriteBatch;
}

export const writeBatch: typeof sdk.writeBatch = (firestore) => {
  if (isDemoSimulation()) return simulatedBatch();
  return sdk.writeBatch(firestore);
};

export const runTransaction: typeof sdk.runTransaction = (firestore, updateFunction, options) => {
  if (isDemoSimulation()) {
    // Lê de verdade, mas não grava nada.
    const tx = {
      get: (ref: sdk.DocumentReference) => sdk.getDoc(ref),
      set: () => tx,
      update: () => tx,
      delete: () => tx,
    };
    return updateFunction(tx as unknown as sdk.Transaction).then((result) => {
      notifySimulatedAction();
      return result;
    });
  }
  return sdk.runTransaction(firestore, updateFunction, options);
};

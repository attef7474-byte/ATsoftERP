import React, { Suspense } from 'react';
import { OperationalEntry } from '../../../../components/factory/operational-capture/entry';

export default function Page() {
  return <Suspense><OperationalEntry /></Suspense>;
}

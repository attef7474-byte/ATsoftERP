import React, { Suspense } from 'react';
import { OperationalRecords } from '../../../../components/factory/operational-capture/records';

export default function Page() {
  return <Suspense><OperationalRecords /></Suspense>;
}

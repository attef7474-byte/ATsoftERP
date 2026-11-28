export const OPERATIONAL_CAPTURE_PERMISSION_KEYS = [
  'operational-record:read',
  'operational-record:create',
  'operational-record:update-draft',
  'operational-record:submit',
  'operational-record:review',
  'operational-record:approve',
  'operational-record:reject-return',
  'operational-record:lock',
  'operational-record:correct',
  'operational-record:read-history',
  'operational-record:print',
  'operational-record:export',
  'operational-record:import',
  'operational-record:attribute-operator',
  'operational-template:read',
  'operational-template:create',
  'operational-template:manage-draft',
  'operational-template:manage-fields',
  'operational-template:manage-versions',
  'operational-template:activate',
  'operational-template:deactivate',
  'operational-report:read',
] as const;

export const OPERATIONAL_CAPTURE_PERMISSIONS = OPERATIONAL_CAPTURE_PERMISSION_KEYS.map(key => {
  const [module, action] = key.split(':');
  return { key, module, action };
});

export const CAPTURE_ACCESS = ['operational-record:read', 'operational-record:create', 'operational-template:read',
  'operational-report:read', 'operational-record:update-draft', 'operational-template:manage-fields'];

import { useAuth } from '../context/AuthContext';
import type { AppModule, ModulePermissions, PermissionAction } from '../types/auth';

export function usePermission(module: AppModule, action: PermissionAction): boolean {
  const { userProfile } = useAuth();
  if (!userProfile || userProfile.status !== 'active' || userProfile.isDeleted) {
    return false;
  }
  if (userProfile.role === 'SUPER_ADMIN') {
    return true;
  }
  return Boolean(userProfile.permissions?.[module]?.[action]);
}

export function useModulePermissions(module: AppModule): ModulePermissions {
  const { userProfile } = useAuth();
  if (!userProfile || userProfile.status !== 'active' || userProfile.isDeleted) {
    return {
      view: false,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: false,
    };
  }
  if (userProfile.role === 'SUPER_ADMIN') {
    return {
      view: true,
      create: true,
      edit: true,
      delete: true,
      approve: true,
      export: true,
    };
  }
  return (
    userProfile.permissions?.[module] ?? {
      view: false,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: false,
    }
  );
}

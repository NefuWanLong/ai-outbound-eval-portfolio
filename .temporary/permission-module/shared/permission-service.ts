/**
 * 权限服务 - 调用权限校验接口
 * 此文件会被复制到各个项目类型对应的目录
 */

/**
 * 权限服务配置
 */
export interface PermissionConfig {
  /** 权限接口基础 URL */
  apiBaseUrl: string;
  /** 角色组 ID */
  roleGroupId: number;
  /** projectId（用作 roleName） */
  projectId: string;
}

/**
 * 获取权限接口基础 URL
 * 根据环境变量判断使用测试还是线上环境
 */
export function getPermissionApiBaseUrl(): string {
  // 客户端：使用 NEXT_PUBLIC_ 版本
  if (typeof window !== 'undefined') {
    const env = process.env.NEXT_PUBLIC_APP_ENV || 'test';
    return env === 'production'
      ? 'https://permission.zhenguanyu.com/ep-permission'
      : 'https://permission-test.zhenguanyu.com/ep-permission';
  }

  // 服务端：使用 APP_ENV 版本
  const env = process.env.APP_ENV;
  return env === 'production'
    ? 'https://permission.zhenguanyu.com/ep-permission'
    : 'https://permission-test.zhenguanyu.com/ep-permission';
}

/**
 * 获取角色组 ID
 * 测试环境：207，生产环境：待定（可通过环境变量配置）
 */
export function getRoleGroupId(): number {
  const env =
    typeof window !== 'undefined'
      ? process.env.NEXT_PUBLIC_APP_ENV || 'test'
      : process.env.APP_ENV || 'test';

  if (env === 'production') {
    return 66;
  }

  return 207;
}

/**
 * 检查用户是否拥有指定角色
 * @param roleName 角色名称（projectId）
 * @param roleGroupId 角色组 ID（可选，默认使用环境配置）
 * @returns Promise<boolean> 是否拥有该角色
 */
export async function checkUserHasRole(
  roleName: string,
  roleGroupId?: number
): Promise<boolean> {
  const apiBaseUrl = getPermissionApiBaseUrl();
  const groupId = roleGroupId ?? getRoleGroupId();

  const url = new URL(`${apiBaseUrl}/user/checkUserHasRole`);
  url.searchParams.set('roleGroupId', groupId.toString());
  url.searchParams.set('roleName', roleName);

  try {
    // 使用 fetch 调用接口，自动携带 cookie
    const response = await fetch(url.toString(), {
      method: 'GET',
      credentials: 'include', // 重要：携带 cookie
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      console.error(
        `[Permission Service] 权限检查失败: ${response.status} ${response.statusText}`
      );
      return false;
    }

    const data = await response.json();

    // 根据接口返回格式解析结果
    // 假设返回格式为 { data: boolean } 或 { success: boolean, data: boolean }
    if (typeof data === 'boolean') {
      return data;
    }
    if (data?.data !== undefined) {
      return Boolean(data.data);
    }
    if (data?.success !== undefined) {
      return Boolean(data.success);
    }

    return false;
  } catch (error) {
    console.error('[Permission Service] 权限检查异常:', error);
    return false;
  }
}

/**
 * 权限服务类（可选，用于更复杂的场景）
 */
export class PermissionService {
  private config: PermissionConfig;

  constructor(config: Partial<PermissionConfig> = {}) {
    this.config = {
      apiBaseUrl: config.apiBaseUrl ?? getPermissionApiBaseUrl(),
      roleGroupId: config.roleGroupId ?? getRoleGroupId(),
      projectId: config.projectId ?? '',
    };
  }

  /**
   * 检查用户是否拥有指定角色
   */
  async hasRole(roleName?: string): Promise<boolean> {
    const name = roleName ?? this.config.projectId;
    if (!name) {
      console.warn('[Permission Service] 角色名称（projectId）未设置');
      return false;
    }

    return checkUserHasRole(name, this.config.roleGroupId);
  }

  /**
   * 更新配置
   */
  updateConfig(config: Partial<PermissionConfig>): void {
    this.config = { ...this.config, ...config };
  }
}

import type { Metadata } from 'next'
import { publicPageMetadata } from '@/lib/site-metadata'
import { Database, LockKeyhole, MonitorSmartphone, ShieldCheck } from 'lucide-react'

import { StaticInfoCardGrid, StaticInfoHero, StaticInfoShell } from '@/components/static-info-page'

export const metadata: Metadata = publicPageMetadata('隐私政策', '了解 FundLive 为提供基金观察、自选、持仓和账号安全能力而保存和使用的信息。', '/privacy')

const sections = [
  {
    title: '我们保存哪些信息',
    icon: Database,
    body: '账户邮箱、显示名称、自选分组、持仓记录（含选填的赎回到账净额和费用）、偏好设置和必要的登录会话会用于提供同步、估值观察和个人工作台能力。',
  },
  {
    title: '本机自选和搜索记录',
    icon: MonitorSmartphone,
    body: '本机自选将基金代码和名称保存在当前浏览器，查看行情时会发送基金代码。在多基金撞衫图点「开始对比」会将选中的基金代码发送到服务器计算，不发送持仓金额。登录不会自动合并；确认合并后，账户已有和成功添加的基金会从本机列表移除。未合并的自选和搜索记录不会随退出登录清除。使用共享设备时，请在自选页清空本机自选，并在浏览器中清除本站数据以移除全部搜索偏好。',
  },
  {
    title: '我们如何使用信息',
    icon: ShieldCheck,
    body: '我们使用这些信息提供基金搜索、持仓估算、公告与披露资料观察和账号安全校验。为排查服务问题，后台按日汇总搜索结果、添加自选和录入持仓的请求次数。这项统计仅在服务内存保留最多 7 天，不包含搜索词、账户、基金代码或金额，不跟踪个人访问轨迹。',
  },
  {
    title: '账号与安全',
    icon: LockKeyhole,
    body: '登录会话使用 HttpOnly Cookie。请不要在备注、导入内容或反馈中填写银行卡号、身份证号、真实交易密码等敏感信息。',
  },
]

export default function PrivacyPage() {
  return (
    <StaticInfoShell subtitle="隐私政策">
      <StaticInfoHero
        eyebrow="隐私与数据"
        title="隐私政策"
        description="FundLive 是面向个人基金观察的工具。我们尽量只收集提供功能所必需的数据，并把敏感配置和登录状态与前端展示隔离。"
      />
      <StaticInfoCardGrid cards={sections} />
    </StaticInfoShell>
  )
}

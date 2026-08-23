import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function IconBase({ size = 18, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  )
}

export const PanelIcon = (props: IconProps) => (
  <IconBase {...props}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></IconBase>
)
export const PlusIcon = (props: IconProps) => (
  <IconBase {...props}><path d="M12 5v14M5 12h14" /></IconBase>
)
export const FolderIcon = (props: IconProps) => (
  <IconBase {...props}><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5Z" /></IconBase>
)
export const LayersIcon = (props: IconProps) => (
  <IconBase {...props}><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></IconBase>
)
export const SettingsIcon = (props: IconProps) => (
  <IconBase {...props}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1V21H9.5v-.09A1.7 1.7 0 0 0 8.4 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4 15a1.7 1.7 0 0 0-.6-1A1.7 1.7 0 0 0 2.4 13H2V9h.4a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.34-1.88l-.06-.06L6.46 3.2l.06.06A1.7 1.7 0 0 0 8.4 3a1.7 1.7 0 0 0 1-.6A1.7 1.7 0 0 0 9.5 2h4v.4a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06.06A1.7 1.7 0 0 0 19 8.4a1.7 1.7 0 0 0 .6 1A1.7 1.7 0 0 0 21 9.5V13h-.4a1.7 1.7 0 0 0-1.2 2Z" /></IconBase>
)
export const SunIcon = (props: IconProps) => (
  <IconBase {...props}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" /></IconBase>
)
export const MoonIcon = (props: IconProps) => (
  <IconBase {...props}><path d="M20.5 14.1A8.5 8.5 0 0 1 9.9 3.5 8.5 8.5 0 1 0 20.5 14.1Z" /></IconBase>
)
export const ArrowUpIcon = (props: IconProps) => (
  <IconBase {...props}><path d="m6 12 6-6 6 6M12 6v12" /></IconBase>
)
export const StopIcon = (props: IconProps) => (
  <IconBase {...props}><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" /></IconBase>
)
export const ChevronIcon = ({ className = '', ...props }: IconProps) => (
  <IconBase className={className} {...props}><path d="m9 18 6-6-6-6" /></IconBase>
)
export const ActivityIcon = (props: IconProps) => (
  <IconBase {...props}><path d="M4 12h3l2-6 4 12 2-6h5" /></IconBase>
)
export const ThinkIcon = (props: IconProps) => (
  <IconBase {...props}><path d="M9 18h6M10 22h4" /><path d="M8.2 14.7A7 7 0 1 1 15.8 14.7c-.9.7-1.4 1.4-1.5 2.3h-4.6c-.1-.9-.6-1.6-1.5-2.3Z" /></IconBase>
)
export const CopyIcon = (props: IconProps) => (
  <IconBase {...props}><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></IconBase>
)
export const InfoIcon = (props: IconProps) => (
  <IconBase {...props}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></IconBase>
)
export const CheckIcon = (props: IconProps) => (
  <IconBase {...props}><path d="m5 12 4 4L19 6" /></IconBase>
)
export const KeyIcon = (props: IconProps) => (
  <IconBase {...props}><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M15 8l2 2M17 6l2 2" /></IconBase>
)
export const XIcon = (props: IconProps) => (
  <IconBase {...props}><path d="m6 6 12 12M18 6 6 18" /></IconBase>
)
export const RawIcon = (props: IconProps) => (
  <IconBase {...props}><path d="m8 9-3 3 3 3M16 9l3 3-3 3M14 5l-4 14" /></IconBase>
)

/* Logo Florus — servido pelo PocketBase backend
   Usa o avatar do usuário fabio como arquivo de logo.
   Evita distorção: usa a imagem PNG original sem redimensionamento inline. */

import pb from '@/lib/pocketbase/client'

interface LogoFlorusProps {
  className?: string
}

export default function LogoFlorus({ className }: LogoFlorusProps) {
  // URL do arquivo no PocketBase (avatar do usuário fabio = logo)
  const logoUrl = pb.files.getURL(
    { id: 'qw7wuixgzkpemxo', collectionId: '_pb_users_auth_' } as any,
    'logo_florus_sm_6pey6kjmmd.png',
  )

  return (
    <img
      src={logoUrl}
      alt="Florus Brasil"
      className={className}
      style={{ height: '40px', width: 'auto' }}
    />
  )
}

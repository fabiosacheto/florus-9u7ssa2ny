/* Logo Florus — SVG vetorial fiel ao original.
   Retângulo verde arredondado com 3 barras + "FLORUS" + "Cosméticos Sob Medida".
   Usado no header e na página de login. */

interface LogoFlorusProps {
  className?: string
}

export default function LogoFlorus({ className }: LogoFlorusProps) {
  return (
    <svg
      viewBox="0 0 340 62"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Florus Cosméticos Sob Medida"
      className={className}
    >
      {/* Símbolo: retângulo verde arredondado com 3 barras */}
      <rect x="0" y="2" width="40" height="40" rx="6" fill="#1C6B3A" />
      <rect x="9" y="11" width="22" height="3.5" rx="1.75" fill="#FFFFFF" />
      <rect x="9" y="18" width="16" height="3.5" rx="1.75" fill="#FFFFFF" />
      <rect x="9" y="25" width="10" height="3.5" rx="1.75" fill="#FFFFFF" />

      {/* FLORUS — fonte sans-serif arredondada, verde escuro */}
      <text
        x="52"
        y="26"
        fontFamily="'Nunito', 'Varela Round', 'Quicksand', 'Poppins', 'Segoe UI', sans-serif"
        fontWeight="700"
        fontSize="26"
        fill="#12452A"
        letterSpacing="1.5"
      >
        FLORUS
      </text>

      {/* Subtítulo — cinza claro, sans-serif */}
      <text
        x="52"
        y="46"
        fontFamily="'Nunito', 'Varela Round', 'Quicksand', 'Poppins', 'Segoe UI', sans-serif"
        fontWeight="400"
        fontSize="11"
        fill="#9CA3AF"
        letterSpacing="0.3"
      >
        Cosméticos Sob Medida
      </text>
    </svg>
  )
}

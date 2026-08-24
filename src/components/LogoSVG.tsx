/* Logo Florus — SVG vetorial embutido no código.
   Recria a marca: símbolo verde à esquerda + "FLORUS" e
   o subtítulo "Cosméticos Sob Medida" abaixo.
   Usado no header do sistema de pedidos. */

interface LogoSVGProps {
  className?: string
}

export default function LogoSVG({ className }: LogoSVGProps) {
  return (
    <svg
      viewBox="0 0 300 61"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Florus Brasil"
      className={className}
    >
      {/* Símbolo: quadrado verde com 3 barras horizontais de comprimento decrescente */}
      <rect x="0" y="0" width="38" height="38" rx="4" fill="#1E6B3C" />
      <rect x="8" y="10" width="22" height="4" rx="2" fill="#FFFFFF" />
      <rect x="8" y="17" width="16" height="4" rx="2" fill="#FFFFFF" />
      <rect x="8" y="24" width="11" height="4" rx="2" fill="#FFFFFF" />

      {/* Texto FLORUS */}
      <text
        x="50"
        y="24"
        fontFamily="'Helvetica Neue', Helvetica, Arial, sans-serif"
        fontWeight="700"
        fontSize="22"
        fill="#12452A"
        letterSpacing="1"
      >
        FLORUS
      </text>

      {/* Subtítulo */}
      <text
        x="50"
        y="42"
        fontFamily="'Helvetica Neue', Helvetica, Arial, sans-serif"
        fontWeight="400"
        fontSize="11"
        fill="#8A8A8A"
        letterSpacing="0.5"
      >
        Cosméticos Sob Medida
      </text>
    </svg>
  )
}

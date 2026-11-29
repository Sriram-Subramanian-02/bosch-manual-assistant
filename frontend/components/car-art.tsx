export default function CarArt() {
  return <svg viewBox="0 0 530 230" fill="none" aria-hidden="true" className="car-art">
    <ellipse cx="270" cy="201" rx="208" ry="12" fill="#000" opacity=".18" />
    <path d="M62 156 79 114 154 99 201 52 339 52 388 102 454 119 474 158 465 186H62Z" fill="#dce2df" stroke="#f5f8f3" strokeWidth="2" />
    <path d="m167 101 42-39h58v39Zm113 0V62h52l39 40Z" fill="#243a38" />
    <path d="m212 67-32 29h82V67Zm74 0v29h73l-29-29Z" fill="#354c48" />
    <path d="m74 139 85-19h220l72 18 11 32H69Z" fill="#bdc9c1" />
    <path d="M175 115h200M270 110v67M176 111l-8 49M374 111l17 54" stroke="#8d9e94" />
    <path d="M219 122h16m87 0h16" stroke="#5e756b" strokeWidth="4" strokeLinecap="round" />
    <path d="m84 124 44-6-6 16-44 7Zm331-7 35 10 9 15-36-9Z" fill="#f6e7bc" />
    <path d="M64 165h37m315 0h55M162 183h230" stroke="#233d36" strokeWidth="12" />
    {[132, 406].map(x => <g key={x}><circle cx={x} cy="177" r="33" fill="#1e302d" /><circle cx={x} cy="177" r="22" fill="#899b91" /><circle cx={x} cy="177" r="16" fill="#cad4cc" /><circle cx={x} cy="177" r="5" fill="#344d43" />{[0,60,120].map(r => <path key={r} d={`M${x} 161v32`} stroke="#61786b" strokeWidth="4" transform={`rotate(${r} ${x} 177)`} />)}</g>)}
    <path d="m184 50 13-8h143l13 8M158 100l-18-7 2 16h19" stroke="#ced8ce" strokeWidth="5" />
  </svg>;
}

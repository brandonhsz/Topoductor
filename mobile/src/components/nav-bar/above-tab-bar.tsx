import { createContext, useContext } from 'react'

const TabBarHeightContext = createContext(0)

/** How much of the screen's bottom a floating tab bar covers, as the keyboard then does; 0 without one. */
export const useBottomBarSpace = (): number => useContext(TabBarHeightContext)
